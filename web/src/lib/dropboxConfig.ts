/** Sind die Schlüssel der Dropbox-App im Hosting hinterlegt? (Ohne Zugriff auf Dropbox oder den Speicher.) */
export function dropboxConfigured(): boolean {
  return !!(process.env.DROPBOX_APP_KEY?.trim() && process.env.DROPBOX_APP_SECRET?.trim());
}
