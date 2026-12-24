-- Name of the notification sound, a file in the app. The API checks the names.
ALTER TABLE preferences ADD COLUMN sound text NOT NULL DEFAULT 'ghost';
