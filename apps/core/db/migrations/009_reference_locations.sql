-- A link can have multiple origins in a single page. Keep the optional
-- navigation data with the link and include it in version copies. Existing
-- documents continue to open at the page until their next content save.
ALTER TABLE document_links ADD COLUMN locations_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE document_versions ADD COLUMN locations_json TEXT NOT NULL DEFAULT '[]';
