-- Scan page templates: a workspace default and an optional per-code choice (NULL = use the workspace default).
ALTER TABLE organizations ADD COLUMN page_template text NOT NULL DEFAULT 'classic'
  CHECK (page_template IN ('classic', 'modern', 'minimal', 'dark', 'elegant'));
ALTER TABLE qr_codes ADD COLUMN page_template text
  CHECK (page_template IN ('classic', 'modern', 'minimal', 'dark', 'elegant'));
