(() => {
  "use strict";

  const FEATURES = [
    ["dashboard", "Nadzorna plošča"],
    ["schedule", "Urnik"],
    ["homework", "Domače naloge"],
    ["grades", "Ocene"],
    ["subjects", "Predmeti"],
    ["quizzes", "Kvizi"],
    ["notices", "Obvestila"],
    ["calendar", "Koledar"],
    ["profile", "Profil"]
  ];

  const NAV = [
    ["dashboard", "⌂", "Nadzorna plošča"],
    ["schedule", "▦", "Urnik"],
    ["homework", "✓", "Domače naloge"],
    ["grades", "◈", "Ocene"],
    ["subjects", "▤", "Predmeti"],
    ["quizzes", "?", "Kvizi"],
    ["notices", "!", "Obvestila"],
    ["calendar", "◫", "Koledar"],
    ["profile", "◎", "Profil"],
    ["admin", "⚙", "Administracija"]
  ];

  let supabase;
  let profile;
  let featureAccess = {};
  let activeModule = "dashboard";
  let quizQuestionsCache = {};
  let realtimeChannel;

  const authView = document.querySelector("#auth-view");
  const dashboardView = document.querySelector("#dashboard-view");
  const content = document.querySelector("#content");
  const toast = document.querySelector("#toast");

  function escapeHtml(value) {
    return String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }

  function formatDate(value, withTime = false) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("sl-SI", withTime
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "medium" }).format(date);
  }

  function formatTime(value) {
    if (!value) return "—";
    return value.slice(0, 5);
  }

  function showToast(message, type = "success") {
    toast.textContent = message;
    toast.className = `toast show ${type}`;
    window.clearTimeout(showToast.timeout);
    showToast.timeout = window.setTimeout(() => {
      toast.className = "toast";
    }, 3800);
  }

  function setFormMessage(form, message, type = "") {
    const target = form.querySelector(".form-message");
    target.textContent = message;
    target.className = `form-message ${type}`;
  }

  function errorMessage(error) {
    return error?.message || "Prišlo je do nepričakovane napake.";
  }

  function canAccess(feature) {
    if (profile?.role === "admin" || profile?.role === "teacher") return true;
    return featureAccess[feature] === true;
  }

  function isStaff() {
    return profile?.role === "admin" || profile?.role === "teacher";
  }

  function initials(name) {
    return (name || "U")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0].toUpperCase())
      .join("");
  }

  function renderNav() {
    const nav = document.querySelector("#main-nav");
    nav.innerHTML = NAV
      .filter(([feature]) => feature === "dashboard" || feature === "admin"
        ? feature === "admin" ? profile.role === "admin" : true
        : canAccess(feature))
      .map(([feature, icon, label]) => `
        <button class="nav-btn ${activeModule === feature ? "active" : ""}"
          data-module="${feature}" type="button">
          <span>${icon}</span><span>${label}</span>
        </button>
      `).join("");
  }

  function setUserHeader() {
    document.querySelector("#user-name").textContent = profile.full_name || profile.email;
    document.querySelector("#user-role").textContent = profile.role;
    document.querySelector("#user-avatar").textContent = initials(profile.full_name);
  }

  async function loadConfig() {
    if (window.SCHOOLHUB_CONFIG?.url && window.SCHOOLHUB_CONFIG?.anonKey) {
      return window.SCHOOLHUB_CONFIG;
    }
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Manjkajo Supabase nastavitve.");
    return response.json();
  }

  async function initialize() {
    try {
      const config = await loadConfig();
      supabase = window.supabase.createClient(config.url, config.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });

      supabase.auth.onAuthStateChange((_event, session) => {
        if (session) loadApplication();
        else showAuth();
      });

      const { data: { session } } = await supabase.auth.getSession();
      if (session) await loadApplication();
      else showAuth();
    } catch (error) {
      showAuth();
      const loginForm = document.querySelector("#login-form");
      setFormMessage(loginForm, errorMessage(error), "error");
    }
  }

  function showAuth() {
    authView.classList.remove("hidden");
    dashboardView.classList.add("hidden");
    if (realtimeChannel) {
      supabase?.removeChannel(realtimeChannel);
      realtimeChannel = null;
    }
  }

  async function loadApplication() {
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      await supabase.auth.signOut();
      return;
    }

    const { data: profileData, error: profileError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", user.id)
      .single();

    if (profileError) throw profileError;
    profile = profileData;

    const { data: accessData, error: accessError } = await supabase
      .from("feature_access")
      .select("feature, enabled")
      .eq("user_id", user.id);

    if (accessError) throw accessError;
    featureAccess = Object.fromEntries(accessData.map((item) => [item.feature, item.enabled]));

    authView.classList.add("hidden");
    dashboardView.classList.remove("hidden");
    setUserHeader();
    renderNav();
    await openModule(activeModule);
    subscribeRealtime();
  }

  function subscribeRealtime() {
    if (realtimeChannel) supabase.removeChannel(realtimeChannel);
    realtimeChannel = supabase.channel("schoolhub-realtime");
    ["assignments", "grades", "notices", "calendar_events", "schedule_entries", "quizzes", "quiz_attempts", "feature_access"]
      .forEach((table) => {
        realtimeChannel.on(
          "postgres_changes",
          { event: "*", schema: "public", table },
          () => {
            if (activeModule === "dashboard" || activeModule === "admin") openModule(activeModule);
            else openModule(activeModule);
          }
        );
      });
    realtimeChannel.subscribe();
  }

  async function openModule(module) {
    activeModule = module;
    renderNav();
    document.querySelector("#topbar-eyebrow").textContent = module === "admin" ? "Nastavitve" : "Šolski pregled";
    document.querySelector("#topbar-title").textContent =
      NAV.find(([feature]) => feature === module)?.[2] || "SchoolHub";
    document.querySelector(".sidebar").classList.remove("open");

    content.innerHTML = `<div class="card empty">Nalagam podatke…</div>`;
    try {
      if (module === "dashboard") await renderDashboard();
      if (module === "schedule") await renderSchedule();
      if (module === "homework") await renderHomework();
      if (module === "grades") await renderGrades();
      if (module === "subjects") await renderSubjects();
      if (module === "quizzes") await renderQuizzes();
      if (module === "notices") await renderNotices();
      if (module === "calendar") await renderCalendar();
      if (module === "profile") await renderProfile();
      if (module === "admin") await renderAdmin();
    } catch (error) {
      content.innerHTML = `<div class="card empty">Napaka pri nalaganju: ${escapeHtml(errorMessage(error))}</div>`;
    }
  }

  function pageHead(title, description, action = "") {
    return `
      <div class="page-head">
        <div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>
        ${action}
      </div>
    `;
  }

  function staffForm(title, fields, formName) {
    if (!isStaff()) return "";
    return `
      <section class="card panel">
        <h3>${escapeHtml(title)}</h3>
        <form class="form-grid" data-form="${formName}">
          ${fields}
          <div class="form-actions wide">
            <button class="primary-btn" type="submit">Shrani</button>
          </div>
          <div class="form-message wide" role="status"></div>
        </form>
      </section>
    `;
  }

  async function renderDashboard() {
    const now = new Date().toISOString();
    const requests = [
      supabase.from("assignments").select("*, subjects(name)").gte("due_at", now).order("due_at").limit(5),
      supabase.from("notices").select("*").order("pinned", { ascending: false }).order("published_at", { ascending: false }).limit(5),
      supabase.from("calendar_events").select("*").gte("starts_at", now).order("starts_at").limit(5)
    ];
    if (canAccess("grades")) {
      requests.push(
        profile.role === "student"
          ? supabase.from("grades").select("*, subjects(name)").eq("student_id", profile.id).order("graded_at", { ascending: false }).limit(5)
          : supabase.from("grades").select("*, subjects(name)").order("graded_at", { ascending: false }).limit(5)
      );
    }
    const results = await Promise.all(requests);
    results.forEach(({ error }) => { if (error) throw error; });
    const [assignments, notices, events, grades] = results.map((result) => result.data || []);

    content.innerHTML = `
      ${pageHead("Dober dan!", "Tukaj je pregled tvoje aktivnosti in pomembnih dogodkov.")}
      <section class="stats-grid">
        <div class="card stat-card"><div class="stat-icon">✓</div><div><strong>${assignments.length}</strong><span>Prihajajoče naloge</span></div></div>
        <div class="card stat-card"><div class="stat-icon">!</div><div><strong>${notices.length}</strong><span>Obvestila</span></div></div>
        <div class="card stat-card"><div class="stat-icon">◫</div><div><strong>${events.length}</strong><span>Prihajajoči dogodki</span></div></div>
        <div class="card stat-card"><div class="stat-icon">◈</div><div><strong>${grades?.length || 0}</strong><span>Novejše ocene</span></div></div>
      </section>
      <section class="module-grid" style="margin-top:18px">
        <div class="card">
          <h3>Prihajajoče naloge</h3>
          <div class="list">${assignments.length ? assignments.map((item) => `
            <div class="list-item"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.subjects?.name || "Splošno")}</span></div><span class="badge warning">${formatDate(item.due_at, true)}</span></div>
          `).join("") : `<div class="empty">Ni prihajajočih nalog.</div>`}</div>
        </div>
        <div class="card">
          <h3>Obvestila</h3>
          <div class="list">${notices.length ? notices.map((item) => `
            <div class="list-item"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.body)}</span></div>${item.pinned ? `<span class="badge">Pripeto</span>` : ""}</div>
          `).join("") : `<div class="empty">Ni obvestil.</div>`}</div>
        </div>
        <div class="card">
          <h3>Koledar</h3>
          <div class="list">${events.length ? events.map((item) => `
            <div class="list-item"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.description || item.event_type)}</span></div><span class="badge">${formatDate(item.starts_at, true)}</span></div>
          `).join("") : `<div class="empty">Ni prihajajočih dogodkov.</div>`}</div>
        </div>
        <div class="card">
          <h3>Ocene</h3>
          <div class="list">${grades?.length ? grades.map((item) => `
            <div class="list-item"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.subjects?.name || "Splošno")}</span></div><span class="badge success">${escapeHtml(item.score)} / ${escapeHtml(item.max_score)}</span></div>
          `).join("") : `<div class="empty">Ni ocen.</div>`}</div>
        </div>
      </section>
    `;
  }

  async function renderSchedule() {
    const { data, error } = await supabase
      .from("schedule_entries")
      .select("*, subjects(name)")
      .order("weekday")
      .order("starts_at");
    if (error) throw error;
    const days = ["", "Ponedeljek", "Torek", "Sreda", "Četrtek", "Petek", "Sobota", "Nedelja"];
    content.innerHTML = `
      ${pageHead("Urnik", "Tedenski urnik in razpored pouka.")}
      ${staffForm("Dodaj uro", `
        <label>Naslov<input name="title" required></label>
        <label>Predmet<select name="subject_id">${await subjectOptions()}</select></label>
        <label>Dan<select name="weekday">${days.slice(1).map((day, i) => `<option value="${i + 1}">${day}</option>`).join("")}</select></label>
        <label>Razred<input name="class_name" placeholder="1.A"></label>
        <label>Začetek<input type="time" name="starts_at" required></label>
        <label>Konec<input type="time" name="ends_at" required></label>
        <label>Prostor<input name="room"></label>
      `, "create-schedule")}
      <section class="card table-wrap">
        <table><thead><tr><th>Dan</th><th>Čas</th><th>Predmet</th><th>Razred</th><th>Prostor</th></tr></thead>
        <tbody>${data.length ? data.map((item) => `
          <tr><td>${days[item.weekday]}</td><td>${formatTime(item.starts_at)}–${formatTime(item.ends_at)}</td><td>${escapeHtml(item.title)}<br><small class="muted">${escapeHtml(item.subjects?.name || "")}</small></td><td>${escapeHtml(item.class_name || "—")}</td><td>${escapeHtml(item.room || "—")}</td></tr>
        `).join("") : `<tr><td colspan="5" class="empty">Urnik je prazen.</td></tr>`}</tbody></table>
      </section>
    `;
  }

  async function renderHomework() {
    const { data, error } = await supabase
      .from("assignments")
      .select("*, subjects(name)")
      .order("due_at");
    if (error) throw error;
    content.innerHTML = `
      ${pageHead("Domače naloge", "Naloge, roki oddaje in razredi.")}
      ${staffForm("Nova domača naloga", `
        <label>Naslov<input name="title" required></label>
        <label>Predmet<select name="subject_id">${await subjectOptions()}</select></label>
        <label>Rok oddaje<input type="datetime-local" name="due_at" required></label>
        <label>Razred<input name="class_name" placeholder="1.A"></label>
        <label class="wide">Opis<textarea name="description"></textarea></label>
      `, "create-assignment")}
      <section class="card">
        <div class="list">${data.length ? data.map((item) => `
          <div class="list-item"><div><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.subjects?.name || "Splošno")} · ${escapeHtml(item.class_name || "Vsi razredi")}</span></div><span class="badge ${new Date(item.due_at) < new Date() ? "warning" : ""}">${formatDate(item.due_at, true)}</span></div>
        `).join("") : `<div class="empty">Ni domačih nalog.</div>`}</div>
      </section>
    `;
  }

  async function renderGrades() {
    let query = supabase.from("grades").select("*, subjects(name), profiles(full_name)").order("graded_at", { ascending: false });
    if (profile.role === "student") query = query.eq("student_id", profile.id);
    const { data, error } = await query;
    if (error) throw error;
    const studentOptions = isStaff() ? await profileOptions("student") : "";
    content.innerHTML = `
      ${pageHead("Ocene", "Pregled ocen in dosežkov.")}
      ${isStaff() ? staffForm("Dodaj oceno", `
        <label>Učenec<select name="student_id">${studentOptions}</select></label>
        <label>Predmet<select name="subject_id">${await subjectOptions()}</select></label>
        <label>Ocena<input type="number" name="score" min="0" step="0.01" required></label>
        <label>Največ<input type="number" name="max_score" min="0.01" step="0.01" value="100" required></label>
        <label>Naslov<input name="title" required></label>
        <label>Datum<input type="date" name="graded_at" value="${new Date().toISOString().slice(0, 10)}" required></label>
      `, "create-grade") : ""}
      <section class="card table-wrap">
        <table><thead><tr>${isStaff() ? "<th>Učenec</th>" : ""}<th>Predmet</th><th>Naslov</th><th>Ocena</th><th>Datum</th></tr></thead>
        <tbody>${data.length ? data.map((item) => `
          <tr>${isStaff() ? `<td>${escapeHtml(item.profiles?.full_name || "—")}</td>` : ""}<td>${escapeHtml(item.subjects?.name || "Splošno")}</td><td>${escapeHtml(item.title)}</td><td><span class="badge success">${escapeHtml(item.score)} / ${escapeHtml(item.max_score)}</span></td><td>${formatDate(item.graded_at)}</td></tr>
        `).join("") : `<tr><td colspan="${isStaff() ? 5 : 4}" class="empty">Ni ocen.</td></tr>`}</tbody></table>
      </section>
    `;
  }

  async function renderSubjects() {
    const { data, error } = await supabase.from("subjects").select("*").order("name");
    if (error) throw error;
    content.innerHTML = `
      ${pageHead("Predmeti", "Šolski predmeti, gradiva in vsebine.")}
      ${staffForm("Dodaj predmet", `
        <label>Ime predmeta<input name="name" required></label>
        <label>Koda<input name="code" placeholder="MAT"></label>
        <label class="wide">Opis<textarea name="description"></textarea></label>
      `, "create-subject")}
      <section class="module-grid">${data.length ? data.map((item) => `
        <div class="card"><div class="card-head"><h3>${escapeHtml(item.name)}</h3><span class="badge">${escapeHtml(item.code || "PREDMET")}</span></div><p class="muted">${escapeHtml(item.description || "Ni opisa.")}</p></div>
      `).join("") : `<div class="card empty">Ni predmetov.</div>`}</section>
    `;
  }

  async function renderQuizzes() {
    const { data: quizzes, error } = await supabase.from("quizzes").select("*, subjects(name)").order("created_at", { ascending: false });
    if (error) throw error;
    let attempts = [];
    if (profile.role === "student") {
      const { data, error: attemptError } = await supabase.from("quiz_attempts").select("*").eq("student_id", profile.id);
      if (attemptError) throw attemptError;
      attempts = data;
    }
    const attemptMap = Object.fromEntries(attempts.map((item) => [item.quiz_id, item]));
    content.innerHTML = `
      ${pageHead("Kvizi", "Interaktivno preverjanje znanja.")}
      ${staffForm("Ustvari kviz", `
        <label>Naslov<input name="title" required></label>
        <label>Predmet<select name="subject_id">${await subjectOptions()}</select></label>
        <label>Rok<input type="datetime-local" name="due_at"></label>
        <label class="wide">Opis<textarea name="description"></textarea></label>
        <label class="wide">Vprašanja (JSON)<textarea name="questions" placeholder='[{"prompt":"2+2?","options":["3","4"],"correct_option":1,"points":1}]' required></textarea></label>
      `, "create-quiz")}
      <section class="module-grid">${quizzes.length ? quizzes.map((item) => {
        const attempt = attemptMap[item.id];
        return `<div class="card">
          <div class="card-head"><h3>${escapeHtml(item.title)}</h3><span class="badge">${escapeHtml(item.subjects?.name || "Splošno")}</span></div>
          <p class="muted">${escapeHtml(item.description || "Brez opisa.")}</p>
          ${attempt ? `<span class="badge success">${escapeHtml(attempt.score)} / ${escapeHtml(attempt.max_score)}</span>` : profile.role === "student" ? `<button class="secondary-btn" data-action="start-quiz" data-quiz-id="${item.id}" type="button">Začni kviz</button>` : `<span class="muted">Kvizi za učence</span>`}
        </div>`;
      }).join("") : `<div class="card empty">Ni kvizov.</div>`}</section>
    `;
  }

  async function renderNotices() {
    const { data, error } = await supabase.from("notices").select("*").order("published_at", { ascending: false });
    if (error) throw error;
    content.innerHTML = `
      ${pageHead("Obvestila", "Šolske novice in pomembna obvestila.")}
      ${staffForm("Novo obvestilo", `
        <label>Naslov<input name="title" required></label>
        <label>Pripeto<select name="pinned"><option value="false">Ne</option><option value="true">Da</option></select></label>
        <label class="wide">Vsebina<textarea name="body" required></textarea></label>
      `, "create-notice")}
      <section class="module-grid">${data.length ? data.map((item) => `
        <div class="card"><div class="card-head"><h3>${escapeHtml(item.title)}</h3>${item.pinned ? `<span class="badge">Pripeto</span>` : ""}</div><p>${escapeHtml(item.body)}</p><small class="muted">${formatDate(item.published_at, true)}</small></div>
      `).join("") : `<div class="card empty">Ni obvestil.</div>`}</section>
    `;
  }

  async function renderCalendar() {
    const { data, error } = await supabase.from("calendar_events").select("*").order("starts_at");
    if (error) throw error;
    content.innerHTML = `
      ${pageHead("Koledar", "Testi, dogodki, ekskurzije in pomembni datumi.")}
      ${staffForm("Dodaj dogodek", `
        <label>Naslov<input name="title" required></label>
        <label>Vrsta<select name="event_type"><option value="event">Dogodek</option><option value="test">Test</option><option value="trip">Ekskurzija</option></select></label>
        <label>Začetek<input type="datetime-local" name="starts_at" required></label>
        <label>Konec<input type="datetime-local" name="ends_at"></label>
        <label>Razred<input name="class_name"></label>
        <label class="wide">Opis<textarea name="description"></textarea></label>
      `, "create-event")}
      <section class="module-grid">${data.length ? data.map((item) => `
        <div class="card"><div class="card-head"><h3>${escapeHtml(item.title)}</h3><span class="badge">${escapeHtml(item.event_type)}</span></div><p>${escapeHtml(item.description || "Brez opisa.")}</p><strong>${formatDate(item.starts_at, true)}</strong></div>
      `).join("") : `<div class="card empty">Koledar je prazen.</div>`}</section>
    `;
  }

  async function renderProfile() {
    content.innerHTML = `
      ${pageHead("Profil", "Nastavitve uporabniškega računa.")}
      <section class="card" style="max-width:760px">
        <form class="form-grid" data-form="profile">
          <label>Ime in priimek<input name="full_name" value="${escapeHtml(profile.full_name)}" required></label>
          <label>Razred<input name="class_name" value="${escapeHtml(profile.class_name || "")}" placeholder="1.A"></label>
          <label>E-pošta<input value="${escapeHtml(profile.email)}" disabled></label>
          <label>Vloga<input value="${escapeHtml(profile.role)}" disabled></label>
          <div class="form-actions wide"><button class="primary-btn" type="submit">Shrani profil</button></div>
          <div class="form-message wide" role="status"></div>
        </form>
      </section>
    `;
  }

  async function renderAdmin() {
    if (profile.role !== "admin") {
      content.innerHTML = `<div class="card empty">Dostop je dovoljen samo administratorju.</div>`;
      return;
    }
    const [{ data: users, error: userError }, { data: access, error: accessError }] = await Promise.all([
      supabase.from("profiles").select("*").order("created_at"),
      supabase.from("feature_access").select("*")
    ]);
    if (userError) throw userError;
    if (accessError) throw accessError;
    const accessMap = Object.fromEntries(access.map((item) => [`${item.user_id}:${item.feature}`, item.enabled]));
    content.innerHTML = `
      ${pageHead("Administracija", "Vloge uporabnikov in dostop do posameznih funkcij.")}
      <section class="card table-wrap">
        <table><thead><tr><th>Uporabnik</th><th>Razred</th><th>Vloga</th>${FEATURES.map(([, label]) => `<th>${escapeHtml(label)}</th>`).join("")}</tr></thead>
        <tbody>${users.map((user) => `
          <tr><td><strong>${escapeHtml(user.full_name || user.email)}</strong><br><small class="muted">${escapeHtml(user.email)}</small></td><td>${escapeHtml(user.class_name || "—")}</td>
          <td><select data-role-user="${user.id}" ${user.id === profile.id ? "disabled" : ""}>${["student", "teacher", "admin"].map((role) => `<option value="${role}" ${role === user.role ? "selected" : ""}>${role}</option>`).join("")}</select></td>
          ${FEATURES.map(([feature]) => `<td><button type="button" class="toggle ${accessMap[`${user.id}:${feature}`] ? "on" : ""}" data-access-user="${user.id}" data-access-feature="${feature}" aria-label="${escapeHtml(feature)}"></button></td>`).join("")}
          </tr>`).join("")}</tbody></table>
      </section>
    `;
  }

  async function subjectOptions() {
    const { data, error } = await supabase.from("subjects").select("id,name").order("name");
    if (error) throw error;
    return `<option value="">Splošno</option>${data.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("")}`;
  }

  async function profileOptions(role) {
    const { data, error } = await supabase.from("profiles").select("id,full_name,email").eq("role", role).order("full_name");
    if (error) throw error;
    return data.map((item) => `<option value="${item.id}">${escapeHtml(item.full_name || item.email)}</option>`).join("");
  }

  async function startQuiz(quizId) {
    const { data, error } = await supabase
      .from("quiz_questions")
      .select("*")
      .eq("quiz_id", quizId)
      .order("id");
    if (error) throw error;
    quizQuestionsCache[quizId] = data;
    content.innerHTML = `
      ${pageHead("Kviz", "Izberi en odgovor za vsako vprašanje.")}
      <section class="card" style="max-width:850px">
        <form data-form="submit-quiz" data-quiz-id="${quizId}">
          ${data.map((question, index) => `
            <div style="margin-bottom:22px">
              <strong>${index + 1}. ${escapeHtml(question.prompt)}</strong>
              ${question.options.map((option, optionIndex) => `
                <label class="quiz-option"><input type="radio" name="answer-${question.id}" value="${optionIndex}" required>${escapeHtml(option)}</label>
              `).join("")}
            </div>
          `).join("")}
          <button class="primary-btn" type="submit">Oddaj kviz</button>
          <div class="form-message" role="status"></div>
        </form>
      </section>
    `;
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    setFormMessage(form, "Obdelujem…");
    try {
      if (form.id === "login-form") {
        const { error } = await supabase.auth.signInWithPassword({
          email: values.email,
          password: values.password
        });
        if (error) throw error;
      } else if (form.id === "register-form") {
        const { error } = await supabase.auth.signUp({
          email: values.email,
          password: values.password,
          options: { data: { full_name: values.full_name } }
        });
        if (error) throw error;
        setFormMessage(form, "Račun je ustvarjen. Če je potrditveni e-poštni naslov omogočen, najprej potrdi račun.", "success");
      } else if (form.id === "bootstrap-form") {
        let authResult = await supabase.auth.signUp({
          email: values.email,
          password: values.password,
          options: { data: { full_name: values.full_name } }
        });
        if (authResult.error) {
          const loginResult = await supabase.auth.signInWithPassword({
            email: values.email,
            password: values.password
          });
          if (loginResult.error) throw authResult.error;
          authResult = loginResult;
        }
        if (!authResult.data.session) {
          setFormMessage(form, "Račun je ustvarjen. Potrdi e-pošto, nato se prijavi in ponovno uporabi bootstrap skrivnost.", "success");
          return;
        }
        const { error: rpcError } = await supabase.rpc("claim_first_admin", { p_secret: values.secret });
        if (rpcError) throw rpcError;
        setFormMessage(form, "Prvi administrator je aktiviran.", "success");
        await loadApplication();
      }
    } catch (error) {
      setFormMessage(form, errorMessage(error), "error");
    }
  }

  async function handleContentSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const formName = form.dataset.form;
    const values = Object.fromEntries(new FormData(form));
    const message = form.querySelector(".form-message");
    if (message) {
      message.textContent = "Shranjujem…";
      message.className = "form-message";
    }

    try {
      if (formName === "create-schedule") {
        const { error } = await supabase.from("schedule_entries").insert({
          title: values.title,
          subject_id: values.subject_id || null,
          weekday: Number(values.weekday),
          starts_at: values.starts_at,
          ends_at: values.ends_at,
          room: values.room || null,
          class_name: values.class_name || null,
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "create-assignment") {
        const { error } = await supabase.from("assignments").insert({
          title: values.title,
          subject_id: values.subject_id || null,
          description: values.description || null,
          due_at: new Date(values.due_at).toISOString(),
          class_name: values.class_name || null,
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "create-grade") {
        const { error } = await supabase.from("grades").insert({
          student_id: values.student_id,
          subject_id: values.subject_id || null,
          title: values.title,
          score: Number(values.score),
          max_score: Number(values.max_score),
          graded_at: values.graded_at,
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "create-subject") {
        const { error } = await supabase.from("subjects").insert({
          name: values.name,
          code: values.code || null,
          description: values.description || null,
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "create-quiz") {
        let questions;
        try {
          questions = JSON.parse(values.questions);
        } catch {
          throw new Error("JSON vprašanj ni veljaven.");
        }
        if (!Array.isArray(questions) || !questions.length) throw new Error("Dodaj vsaj eno vprašanje.");
        const { error: quizError } = await supabase.rpc("create_quiz", {
          p_title: values.title,
          p_subject_id: values.subject_id || null,
          p_description: values.description || null,
          p_due_at: values.due_at ? new Date(values.due_at).toISOString() : null,
          p_questions: questions
        });
        if (quizError) throw quizError;
      } else if (formName === "create-notice") {
        const { error } = await supabase.from("notices").insert({
          title: values.title,
          body: values.body,
          pinned: values.pinned === "true",
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "create-event") {
        const { error } = await supabase.from("calendar_events").insert({
          title: values.title,
          event_type: values.event_type,
          starts_at: new Date(values.starts_at).toISOString(),
          ends_at: values.ends_at ? new Date(values.ends_at).toISOString() : null,
          class_name: values.class_name || null,
          description: values.description || null,
          created_by: profile.id
        });
        if (error) throw error;
      } else if (formName === "profile") {
        const { error } = await supabase.from("profiles").update({
          full_name: values.full_name,
          class_name: values.class_name || null
        }).eq("id", profile.id);
        if (error) throw error;
        profile.full_name = values.full_name;
        profile.class_name = values.class_name || null;
        setUserHeader();
      } else if (formName === "submit-quiz") {
        const quizId = form.dataset.quizId;
        const questions = quizQuestionsCache[quizId] || [];
        const answers = questions.map((question) => {
          const selected = form.querySelector(`input[name="answer-${question.id}"]:checked`);
          return { question_id: question.id, answer: selected ? Number(selected.value) : null };
        });
        const score = questions.reduce((total, question, index) =>
          answers[index].answer === question.correct_option ? total + question.points : total, 0);
        const maxScore = questions.reduce((total, question) => total + question.points, 0);
        const { error } = await supabase.from("quiz_attempts").insert({
          quiz_id: quizId,
          student_id: profile.id,
          answers,
          score,
          max_score: maxScore
        });
        if (error) throw error;
        showToast(`Kviz oddan: ${score} / ${maxScore}`);
        await openModule("quizzes");
        return;
      }

      showToast("Podatki so shranjeni.");
      if (message) {
        message.textContent = "Shranjeno.";
        message.className = "form-message success";
      }
      await openModule(activeModule);
    } catch (error) {
      if (message) {
        message.textContent = errorMessage(error);
        message.className = "form-message error";
      }
      showToast(errorMessage(error), "error");
    }
  }

  async function handleContentClick(event) {
    const moduleButton = event.target.closest("[data-module]");
    if (moduleButton) {
      openModule(moduleButton.dataset.module);
      return;
    }
    const quizButton = event.target.closest("[data-action='start-quiz']");
    if (quizButton) {
      try {
        await startQuiz(quizButton.dataset.quizId);
      } catch (error) {
        showToast(errorMessage(error), "error");
      }
      return;
    }
    const roleSelect = event.target.closest("[data-role-user]");
    if (roleSelect) return;
    const accessButton = event.target.closest("[data-access-user]");
    if (accessButton) {
      const enabled = !accessButton.classList.contains("on");
      try {
        const { error } = await supabase.rpc("set_feature_access", {
          p_user_id: accessButton.dataset.accessUser,
          p_feature: accessButton.dataset.accessFeature,
          p_enabled: enabled
        });
        if (error) throw error;
        accessButton.classList.toggle("on", enabled);
        showToast("Dostop je posodobljen.");
      } catch (error) {
        showToast(errorMessage(error), "error");
      }
    }
  }

  async function handleRoleChange(event) {
    const select = event.target.closest("[data-role-user]");
    if (!select) return;
    try {
      const { error } = await supabase.rpc("set_user_role", {
        p_user_id: select.dataset.roleUser,
        p_role: select.value
      });
      if (error) throw error;
      showToast("Vloga je posodobljena.");
      await openModule("admin");
    } catch (error) {
      showToast(errorMessage(error), "error");
      await openModule("admin");
    }
  }

  document.querySelectorAll("[data-auth-tab]").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll("[data-auth-tab]").forEach((item) => item.classList.toggle("active", item === tab));
      document.querySelectorAll("[data-auth-panel]").forEach((panel) =>
        panel.classList.toggle("hidden", panel.dataset.authPanel !== tab.dataset.authTab));
    });
  });

  document.querySelectorAll(".auth-form").forEach((form) => form.addEventListener("submit", handleAuthSubmit));
  content.addEventListener("submit", handleContentSubmit);
  content.addEventListener("click", handleContentClick);
  content.addEventListener("change", handleRoleChange);
  document.querySelector("#logout-btn").addEventListener("click", async () => {
    await supabase.auth.signOut();
  });
  document.querySelector("#menu-btn").addEventListener("click", () => {
    document.querySelector(".sidebar").classList.toggle("open");
  });

  initialize();
})();
