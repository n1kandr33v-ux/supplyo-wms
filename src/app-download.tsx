import {Smartphone,ArrowUpRight,Download} from 'lucide-react';
import {Button} from './components/ui/button';
import './app-download.css';
export function AppDownload(){return <div className="app-download"><h1>Мобильное приложение</h1><p className="live-subtitle">supply для работы на складе с телефона</p>
 <section className="live-card app-download-card"><div className="app-download-heading"><span className="app-download-icon"><Smartphone size={28}/></span><div><h2>supply для Android</h2><p>Версия 0.3.3 · Android 8.0 и новее</p></div></div>
 <p className="app-download-description">Сборка заказов WB и инвентаризация на телефоне. Используйте тот же аккаунт, что и на сайте.</p>
 <div className="app-download-actions"><Button asChild><a href="tg://resolve?domain=supplyteambot&start=app">Получить в Telegram <ArrowUpRight size={16}/></a></Button><Button asChild variant="secondary"><a href="/downloads/supply-android-0.3.3.apk" download><Download size={16}/>Скачать APK</a></Button></div>
 <p className="app-download-bot-hint">Или отправьте <code>/app</code> боту <strong>@supplyteambot</strong>. Он пришлёт файл и инструкцию.</p>
 <div className="app-download-install"><h3>Как установить</h3><ol><li><span>1</span><div><strong>Получите файл на телефоне</strong><p>Откройте бота в Telegram и скачайте APK. Если вы уже на Android, можно нажать «Скачать APK» прямо здесь.</p></div></li><li><span>2</span><div><strong>Откройте APK и установите</strong><p>Если Android попросит разрешение, разрешите установку для Telegram или файлового менеджера. Если файл не открывается из чата, сохраните его в «Загрузки» и откройте оттуда.</p></div></li><li><span>3</span><div><strong>Войдите в supply</strong><p>Используйте почту и пароль своего аккаунта. При сканировании камерой приложение попросит доступ к камере.</p></div></li></ol></div>
 </section></div>;}
