import { useState } from 'react';
import './cookie-notice.css';

const storageKey = 'supply-cookie-notice-v1';
function acknowledged() {
  try { return localStorage.getItem(storageKey) !== null; } catch { return false; }
}

export function CookieNotice() {
  const [hidden, setHidden] = useState(acknowledged);
  if (hidden) return null;
  function accept() {
    try { localStorage.setItem(storageKey, JSON.stringify({ version: 1, acknowledgedAt: new Date().toISOString() })); } catch { /* Keep the site usable when storage is unavailable. */ }
    setHidden(true);
  }
  return <section className="supply-cookie-notice" aria-label="Использование cookie">
    <div><h2>Используем cookie</h2><p>Необходимые cookie помогают войти в аккаунт и сохранить сеанс. Также сохраняем настройки склада, принтера и интерфейса в браузере. Рекламные и аналитические cookie не используем. <a href="/legal/cookies.html" target="_blank" rel="noopener noreferrer">Политика cookie</a></p></div>
    <button type="button" onClick={accept}>Понятно</button>
  </section>;
}
