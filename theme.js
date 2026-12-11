// Applica il tema scelto prima del primo disegno, per evitare il lampo chiaro/scuro.
try {
  const t = localStorage.getItem('theme');
  if (t === 'dark') document.documentElement.dataset.theme = t;
} catch { /* storage non disponibile: resta il tema chiaro */ }
