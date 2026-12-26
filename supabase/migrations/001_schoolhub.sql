-- SchoolHub database schema
-- Run this migration in the Supabase SQL editor or with the Supabase CLI.

CREATE TYPE public.schoolhub_role AS ENUM ('student', 'teacher', 'admin');

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text NOT NULL DEFAULT '',
  role public.schoolhub_role NOT NULL DEFAULT 'student',
  class_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.feature_access (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  feature text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature)
);

CREATE TABLE public.subjects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  code text,
  description text,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.schedule_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  title text NOT NULL,
  weekday integer NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  starts_at time NOT NULL,
  ends_at time NOT NULL CHECK (ends_at > starts_at),
  room text,
  class_name text,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  due_at timestamptz NOT NULL,
  class_name text,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.grades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  title text NOT NULL,
  score numeric(5,2) NOT NULL CHECK (score >= 0),
  max_score numeric(5,2) NOT NULL CHECK (max_score > 0),
  graded_at date NOT NULL DEFAULT current_date,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.quizzes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id uuid REFERENCES public.subjects(id) ON DELETE SET NULL,
  title text NOT NULL,
  description text,
  due_at timestamptz,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE public.quiz_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  prompt text NOT NULL,
  options jsonb NOT NULL,
  correct_option integer NOT NULL,
  points integer NOT NULL DEFAULT 1 CHECK (points > 0)
);

CREATE TABLE public.quiz_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  student_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  score numeric(5,2) NOT NULL DEFAULT 0,
  max_score numeric(5,2) NOT NULL DEFAULT 0,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (quiz_id, student_id)
);

CREATE TABLE public.notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  published_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.profiles(id)
);

CREATE TABLE public.calendar_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  description text,
  event_type text NOT NULL DEFAULT 'event',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  class_name text,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX grades_student_idx ON public.grades(student_id);
CREATE INDEX assignments_due_idx ON public.assignments(due_at);
CREATE INDEX calendar_starts_idx ON public.calendar_events(starts_at);
CREATE INDEX quiz_attempts_student_idx ON public.quiz_attempts(student_id);

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.profiles
  WHERE id = auth.uid() AND role = 'admin'
) $$;

CREATE OR REPLACE FUNCTION public.is_teacher()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.profiles
  WHERE id = auth.uid() AND role = 'teacher'
) $$;

CREATE OR REPLACE FUNCTION public.has_feature_access(p_feature text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$ SELECT public.is_admin() OR public.is_teacher() OR EXISTS (
  SELECT 1 FROM public.feature_access
  WHERE user_id = auth.uid()
    AND feature = p_feature
    AND enabled
) $$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')
  );

  INSERT INTO public.feature_access (user_id, feature)
  SELECT NEW.id, feature
  FROM unnest(ARRAY[
    'dashboard', 'schedule', 'homework', 'grades', 'subjects',
    'quizzes', 'notices', 'calendar', 'profile'
  ]) AS feature;

  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE OR REPLACE FUNCTION public.set_user_role(p_user_id uuid, p_role public.schoolhub_role)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only administrators can change roles';
  END IF;
  UPDATE public.profiles SET role = p_role, updated_at = now() WHERE id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_feature_access(
  p_user_id uuid,
  p_feature text,
  p_enabled boolean
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only administrators can change feature access';
  END IF;
  INSERT INTO public.feature_access (user_id, feature, enabled)
  VALUES (p_user_id, p_feature, p_enabled)
  ON CONFLICT (user_id, feature)
  DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_first_admin(p_secret text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  configured_secret text;
BEGIN
  configured_secret := current_setting('app.settings.schoolhub_bootstrap_secret', true);
  IF configured_secret IS NULL OR configured_secret = '' OR p_secret IS DISTINCT FROM configured_secret THEN
    RAISE EXCEPTION 'Invalid bootstrap secret';
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE role = 'admin') THEN
    RAISE EXCEPTION 'An administrator already exists';
  END IF;
  UPDATE public.profiles
  SET role = 'admin', updated_at = now()
  WHERE id = auth.uid();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_quiz(
  p_title text,
  p_description text,
  p_due_at timestamptz,
  p_subject_id uuid,
  p_questions jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz_id uuid;
  v_question jsonb;
BEGIN
  IF NOT (public.is_admin() OR public.is_teacher()) THEN
    RAISE EXCEPTION 'Only staff can create quizzes';
  END IF;
  IF jsonb_typeof(p_questions) <> 'array' OR jsonb_array_length(p_questions) = 0 THEN
    RAISE EXCEPTION 'At least one question is required';
  END IF;

  INSERT INTO public.quizzes (
    title, description, due_at, subject_id, created_by
  )
  VALUES (
    p_title, p_description, p_due_at, p_subject_id, auth.uid()
  )
  RETURNING id INTO v_quiz_id;

  FOR v_question IN SELECT value FROM jsonb_array_elements(p_questions)
  LOOP
    IF jsonb_typeof(v_question -> 'options') <> 'array'
       OR jsonb_array_length(v_question -> 'options') < 2 THEN
      RAISE EXCEPTION 'Each question requires at least two options';
    END IF;
    INSERT INTO public.quiz_questions (
      quiz_id, prompt, options, correct_option, points
    )
    VALUES (
      v_quiz_id,
      v_question ->> 'prompt',
      v_question -> 'options',
      (v_question ->> 'correct_option')::integer,
      COALESCE((v_question ->> 'points')::integer, 1)
    );
  END LOOP;

  RETURN v_quiz_id;
END;
$$;

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feature_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subjects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.grades ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.calendar_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Profiles: read own or staff" ON public.profiles
FOR SELECT TO authenticated
USING (id = auth.uid() OR public.is_admin() OR public.is_teacher());

CREATE POLICY "Profiles: update own identity" ON public.profiles
FOR UPDATE TO authenticated
USING (id = auth.uid())
WITH CHECK (id = auth.uid());

CREATE POLICY "Feature access: read own or admin" ON public.feature_access
FOR SELECT TO authenticated
USING (user_id = auth.uid() OR public.is_admin());

CREATE POLICY "Subjects: read with access" ON public.subjects
FOR SELECT TO authenticated
USING (public.has_feature_access('subjects'));

CREATE POLICY "Subjects: staff write" ON public.subjects
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Schedule: read with access" ON public.schedule_entries
FOR SELECT TO authenticated
USING (public.has_feature_access('schedule'));

CREATE POLICY "Schedule: staff write" ON public.schedule_entries
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Homework: read with access" ON public.assignments
FOR SELECT TO authenticated
USING (public.has_feature_access('homework'));

CREATE POLICY "Homework: staff write" ON public.assignments
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Grades: own read" ON public.grades
FOR SELECT TO authenticated
USING (
  (student_id = auth.uid() AND public.has_feature_access('grades'))
  OR public.is_admin()
  OR public.is_teacher()
);

CREATE POLICY "Grades: staff write" ON public.grades
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Quizzes: read with access" ON public.quizzes
FOR SELECT TO authenticated
USING (public.has_feature_access('quizzes'));

CREATE POLICY "Quizzes: staff write" ON public.quizzes
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Quiz questions: read with access" ON public.quiz_questions
FOR SELECT TO authenticated
USING (public.has_feature_access('quizzes'));

CREATE POLICY "Quiz questions: staff write" ON public.quiz_questions
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Quiz attempts: own read" ON public.quiz_attempts
FOR SELECT TO authenticated
USING (
  student_id = auth.uid()
  OR public.is_admin()
  OR public.is_teacher()
);

CREATE POLICY "Quiz attempts: own insert" ON public.quiz_attempts
FOR INSERT TO authenticated
WITH CHECK (
  student_id = auth.uid()
  AND public.has_feature_access('quizzes')
);

CREATE POLICY "Notices: read with access" ON public.notices
FOR SELECT TO authenticated
USING (public.has_feature_access('notices'));

CREATE POLICY "Notices: staff write" ON public.notices
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

CREATE POLICY "Calendar: read with access" ON public.calendar_events
FOR SELECT TO authenticated
USING (public.has_feature_access('calendar'));

CREATE POLICY "Calendar: staff write" ON public.calendar_events
FOR ALL TO authenticated
USING (public.is_admin() OR public.is_teacher())
WITH CHECK (public.is_admin() OR public.is_teacher());

REVOKE ALL ON FUNCTION public.claim_first_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_first_admin(text) TO authenticated;
REVOKE ALL ON FUNCTION public.create_quiz(text, text, timestamptz, uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_quiz(text, text, timestamptz, uuid, jsonb) TO authenticated;
REVOKE ALL ON FUNCTION public.set_user_role(uuid, public.schoolhub_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_user_role(uuid, public.schoolhub_role) TO authenticated;
REVOKE ALL ON FUNCTION public.set_feature_access(uuid, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_feature_access(uuid, text, boolean) TO authenticated;

REVOKE UPDATE ON public.profiles FROM authenticated;
GRANT UPDATE (full_name, class_name) ON public.profiles TO authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE
  public.assignments,
  public.grades,
  public.notices,
  public.calendar_events,
  public.schedule_entries,
  public.quizzes,
  public.quiz_attempts,
  public.feature_access;
