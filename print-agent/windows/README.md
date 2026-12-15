# supply Print Agent — приложение с ярлыком

Скачайте `supply-print-agent-setup.exe` в настройках печати сайта. Установка доступна без прав администратора в `%LOCALAPPDATA%/supply/PrintAgent`. Установщик создаёт ярлыки «supply — печать» на рабочем столе (по выбору) и в меню «Пуск». Автозапуск Windows не изменяется. Рабочие настройки, идентификатор устройства и журнал принятых заданий сохраняются в прежнем `%LOCALAPPDATA%/ZakypitPrintAgent`.

Для обновления запущенного установленного агента завершите его через меню в трее и повторите установку. Установщик не останавливает печать и не удаляет историю. Переносимый EXE также остаётся доступен.

Агент слушает только `127.0.0.1:17891`. Статус и список принтеров доступны сайту; печать разрешена с доверенных origin и заголовком X-WMS-Print-Agent. Ключи WB агенту не передаются. Поддержаны одиночная и пакетная печать до 1000 этикеток, 58×40 мм. Все изображения декодируются до отправки в Windows; весь пакет — одно задание PrintDocument. Повтор с тем же ID и теми же данными использует прежний результат. Изменённые/неопределённые задания блокируются. Ответ агента подтверждает принятие в очередь, а не физический выход бумаги.

В меню трея: открыть supply, открыть журнал, выход. Выход дожидается уже принятых заданий и не прерывает их принудительно. Настройки принтера выбираются на сайте и сохраняются для рабочего браузера.

## Сборка

`print-agent/windows/SupplyPrintAgent.cs` — исходный код нативного .NET-агента, без PowerShell-обёртки и извлекаемых сценариев.

Из корня репозитория:

```powershell
./print-agent/windows/build.ps1
```

Используется штатный csc.exe из .NET Framework Windows. Результат: `public/downloads/supply-print-agent.exe`. Иконка supply включена в файл.

Для изолированных проверок поддержаны `--port`, `--state-dir`, `--no-tray`, `--stop-file`; рабочие значения по умолчанию и старые данные ими не меняются.

Проверено запуском с отдельными портом и каталогом: health/printers, чтение старого формата конфигурации и completed job, защита изменённого/started job, origin/header, корректное завершение. Реальная печать в автоматическом тесте не выполнялась. Требуется приёмка печати на клиентском принтере.

Ozon label support (2026-11-12): version 2026.11.12-ozon-media reports mediaSizes/deviceId, stores a stable device-id.txt in the existing state directory, accepts optional width_mm/height_mm on each sticker and uses that size for each page. Legacy WB requests keep 58x40 mm. Print-batch digest/job deduplication still includes the exact body; device_id, when supplied, must match this agent. No PDF reader, separate unpacking or new printer installation is needed; the server rasterizes the protected Ozon PDF at 300 dpi. Replace the running old portable executable once to use this capability. Native receipt means spool acceptance, not a hardware paper-output guarantee.
