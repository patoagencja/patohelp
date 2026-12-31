/**
 * Straight to Storage with the signed upload URL - the same request
 * supabase-js's uploadToSignedUrl makes, through XHR for the progress bar
 * a 50 MB video deserves. Rejects with "rejected" when Storage refused the
 * file itself (type, size), "network" when the connection dropped.
 */
export function putFile(signedUrl: string, body: Blob, onProgress: (share: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (key) {
      xhr.setRequestHeader("apikey", key);
      xhr.setRequestHeader("Authorization", `Bearer ${key}`);
    }
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(xhr.status === 413 || xhr.status === 400 ? "rejected" : `http-${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new Error("network"));
    const form = new FormData();
    form.append("cacheControl", "3600");
    form.append("", body);
    xhr.send(form);
  });
}

/** The message under a file whose upload failed. */
export function putFileError(err: unknown): string {
  return err instanceof Error && err.message === "rejected"
    ? "Serwer odrzucił plik - sprawdź format i rozmiar."
    : "Wysyłka przerwana - sprawdź połączenie i spróbuj ponownie.";
}
