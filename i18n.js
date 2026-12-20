'use strict';

const IGDL = (() => {
  const languages = { en: 'English', tr: 'Türkçe', de: 'Deutsch', es: 'Español' };
  const codes = Object.keys(languages);
  const messages = {
    reset: ["Reset","Sıfırla","Zurücksetzen","Restablecer"],
    accountPath: ["{account}","{profil}","{Konto}","{cuenta}"],
    invalidPath: ["Not saved. Use a subfolder such as Media/Instagram.","Kaydedilmedi. Medya/Instagram gibi bir alt klasör girin.","Nicht gespeichert. Unterordner wie Medien/Instagram eingeben.","Sin guardar. Usa una subcarpeta como Fotos/Instagram."],
    lastRoot: ["Based on the last confirmed download folder","Son doğrulanan indirme klasörüne göre","Letzter bestätigter Downloadordner","Última carpeta de descarga confirmada"],
    destination: ["Download location","İndirme konumu","Speicherort","Destino"],
    language: ["Language","Dil","Sprache","Idioma"],
    settings: ["Settings","Ayarlar","Einstellungen","Ajustes"],
    all: ["Download all","Tümünü indir","Alle herunterladen","Descargar todo"],
    list: ["Media","Medyalar","Medien","Contenido"],
    count: ["Media: {0}","Medya: {0}","Medien: {0}","Archivos: {0}"],
    enabled: ["Enable extension","Eklentiyi etkinleştir","Erweiterung aktivieren","Activar extensión"],
    parallel: ["Parallel downloads","Paralel indirmeler","Parallele Downloads","Descargas simultáneas"],
    folder: ["Folder","Klasör","Ordner","Carpeta"],
    hint: ["Use the arrow on a photo or video to save the best available version.","Mevcut en kaliteli sürümü kaydetmek için fotoğraf veya videodaki oka basın.","Klicke auf den Pfeil im Foto oder Video, um die beste verfügbare Version zu speichern.","Pulsa la flecha de la foto o del vídeo para guardar la mejor versión disponible."],
    video: ["Video","Video","Video","Vídeo"],
    photo: ["Photo","Fotoğraf","Foto","Foto"],
    saveVideo: ["Download video","Videoyu indir","Video herunterladen","Descargar vídeo"],
    savePhoto: ["Download photo","Fotoğrafı indir","Foto herunterladen","Descargar foto"],
    unknown: ["Unknown account","Profil bilinmiyor","Unbekanntes Konto","Cuenta desconocida"],
    close: ["Close","Kapat","Schließen","Cerrar"],
    loading: ["Loading media…","Medyalar yükleniyor…","Medien werden geladen…","Cargando contenido…"],
    empty: ["No media found. Scroll to load more.","Medya bulunamadı. Daha fazlası için kaydırın.","Keine Medien gefunden. Scrolle weiter.","No se encontró contenido. Desplázate para cargar más."],
    missing: ["Media unavailable. Reopen the post and try again.","Medya bulunamadı. Gönderiyi yeniden açıp tekrar deneyin.","Medium nicht verfügbar. Öffne den Beitrag erneut.","Contenido no disponible. Vuelve a abrir la publicación."],
    reload: ["Extension updated. Reload this tab.","Eklenti güncellendi. Sekmeyi yenileyin.","Erweiterung aktualisiert. Lade den Tab neu.","Extensión actualizada. Recarga la pestaña."],
    progress: ["Processed {0} of {1}","İşlenen: {0}/{1}","Verarbeitet: {0} von {1}","Procesados: {0} de {1}"],
    summary: ["Saved: {0} · Canceled: {1} · Failed: {2}","İndirilen: {0} · İptal: {1} · Hata: {2}","Gespeichert: {0} · Abgebrochen: {1} · Fehler: {2}","Guardados: {0} · Cancelados: {1} · Errores: {2}"],
    completed: ["Download complete","İndirme tamamlandı","Download abgeschlossen","Descarga completada"],
    canceled: ["Download canceled","İndirme iptal edildi","Download abgebrochen","Descarga cancelada"],
    failed: ["Download failed. Check your browser’s downloads for details.","İndirme başarısız. Ayrıntılar için tarayıcının indirilenler bölümüne bakın.","Download fehlgeschlagen. Details findest du in den Browser-Downloads.","Error de descarga. Consulta las descargas del navegador."],
    network: ["Connection lost. Check your network and retry.","Bağlantı kesildi. Ağınızı kontrol edip tekrar deneyin.","Verbindung unterbrochen. Prüfe dein Netzwerk.","Conexión interrumpida. Comprueba la red."],
    space: ["Not enough disk space. Free up space and retry.","Diskte yer yok. Yer açıp tekrar deneyin.","Zu wenig Speicherplatz. Gib Speicherplatz frei.","Espacio insuficiente. Libera espacio y vuelve a intentarlo."],
    blocked: ["Saving was blocked. Check folder permissions and browser settings.","Kayıt engellendi. Klasör izinlerini ve tarayıcı ayarlarını kontrol edin.","Speichern blockiert. Prüfe Ordnerrechte und Browsereinstellungen.","Guardado bloqueado. Revisa los permisos y el navegador."],
    expired: ["Media link unavailable. Refresh Instagram and retry.","Medya bağlantısı kullanılamıyor. Instagram’ı yenileyip tekrar deneyin.","Medienlink nicht verfügbar. Lade Instagram neu.","Enlace no disponible. Recarga Instagram."],
    limit: ["Instagram is limiting requests. Try again later.","Instagram istekleri sınırlıyor. Daha sonra tekrar deneyin.","Instagram begrenzt Anfragen. Versuche es später erneut.","Instagram limita las solicitudes. Inténtalo más tarde."],
    subtitle: ["Stories, Reels, posts and carousels","Hikâyeler, Reels, gönderiler ve albümler","Storys, Reels, Beiträge und Karussells","Historias, Reels, publicaciones y carruseles"],
    arrows: ["Show download buttons","İndirme butonlarını göster","Download-Buttons anzeigen","Mostrar botones de descarga"],
    files: ["Files downloaded at once","Aynı anda indirilen dosya sayısı","Gleichzeitige Dateidownloads","Archivos a la vez"],
    inside: ["Inside your Downloads folder","İndirilenler klasörünüzün içinde","Im Download-Ordner","Dentro de Descargas"],
    page: ["On page","Sayfada","Auf Seite","En página"],
    queued: ["Queued","Kuyrukta","Wartend","En cola"],
    active: ["Active","İndiriliyor","Aktiv","Activas"],
    ready: ["Ready on Instagram","Instagram’da hazır","Auf Instagram bereit","Listo en Instagram"],
    off: ["Extension disabled","Eklenti kapalı","Erweiterung deaktiviert","Extensión desactivada"],
    inactive: ["Open an Instagram tab to get started.","Başlamak için Instagram sekmesi açın.","Öffne einen Instagram-Tab.","Abre una pestaña de Instagram."],
    open: ["Open Instagram","Instagram’ı aç","Instagram öffnen","Abrir Instagram"],
  };

  function translate(lang, key, ...args) {
    const line = messages[key] || messages.failed;
    return (line[codes.indexOf(lang)] || line[0]).replace(/\{(\d+)\}/g, (_, i) => args[i] ?? '');
  }

  function errorKey(reason) {
    const s = String(reason);
    if (/cancel|iptal|abgebrochen|abbruch/i.test(s)) return 'canceled';
    if (/context invalidated|extension context/i.test(s)) return 'reload';
    if (/no_space|disk full/i.test(s)) return 'space';
    if (/blocked|virus|security|access_denied|invalid filename|file_name/i.test(s)) return 'blocked';
    if (/429/.test(s)) return 'limit';
    if (/40[134]|410|forbidden|unauthorized|bad_content|unsupported url/i.test(s)) return 'expired';
    if (/network|timed? ?out|fetch|abort/i.test(s)) return 'network';
    return 'failed';
  }

  function localize(root, lang) {
    const code = Object.hasOwn(languages, lang) ? lang : 'en';
    root.querySelectorAll('[data-msg]').forEach(n => n.textContent = translate(code, n.dataset.msg));
    root.querySelectorAll('[data-label]').forEach(n => {
      n.title = translate(code, n.dataset.label);
      n.setAttribute('aria-label', n.title);
    });
    const select = root.querySelector('[data-language]');
    if (!select.options.length) codes.forEach(k => select.add(new Option(languages[k], k)));
    select.value = code;
    return code;
  }
  return { languages, messages, translate, errorKey, localize };
})();
