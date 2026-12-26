module.exports = (_request, response) => {
  const url = process.env.SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    response.status(500).json({
      error: "SUPABASE_URL and SUPABASE_ANON_KEY are required."
    });
    return;
  }

  response.setHeader("Cache-Control", "no-store");
  response.status(200).json({ url, anonKey });
};
