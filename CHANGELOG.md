# Changelog

## 0.1.1 — 2026-12-03

### Автоматическая настройка и запуск / Automatic setup and startup — 2026-12-04

- FPS включён по умолчанию при новой установке; сохранённое отключение остаётся в силе.
- Добавлены автоматическая проверка доступа Windows и однократная первичная настройка через стандартный запрос UAC. После выдачи доступа плагин просит перезагрузить устройство, только если это необходимо. Ручные команды и дополнительные файлы не нужны.
- Отмена запроса не приводит к повторным запросам при каждом запуске. Повторная попытка доступна в сообщении плагина. Настройка применяется к игровой учётной записи, даже если UAC подтверждает другой администратор.
- Ошибки на русском и английском объясняют следующий шаг; технические подробности можно раскрыть отдельно. Отказ доступа к процессу игры отличается от отсутствия права на измерение FPS.
- Необязательные уведомления Steam и временные ошибки обнаружения/открытия оверлея больше не останавливают автоматический запуск навсегда.
- FPS is enabled by default on new installations; an existing saved disabled state is preserved.
- Added automatic Windows access checks and one-time setup through the standard UAC prompt. A restart is requested only when needed after access is granted. No manual commands or additional files are required.
- Cancelling the prompt does not trigger repeated prompts on each launch. Retry is available in the status message. Setup targets the gaming account even when a different administrator approves UAC.
- English and Russian errors explain the next step, with expandable technical details. Game-process access failures are distinguished from FPS measurement permission failures.
- Missing optional Steam notifications and transient overlay discovery/window errors no longer permanently stop automatic startup.

### Патч анимаций / Animation patch — 2026-12-03

Номер версии сохранён: 0.1.1. / Plugin version remains 0.1.1.

- Появление и скрытие HUD используют одинаковый переход прозрачности за 140 мс. Окно сразу создаётся на выбранном месте, без перемещения из начальных координат и повторного закрепления.
- Поздняя загрузка шрифта не перемещает видимый счётчик. Быстрые переключения отменяют старое появление; отложенное закрытие не затрагивает новое окно.
- Переходы контролов настроек приведены к 120 мс. Списки проявляются после расчёта положения, фокус и закрытие по Esc остаются мгновенными.
- Уменьшение движения Windows отключает анимации HUD и настроек. При приостановке композитора закрытие окна ограничено по времени.
- Подписи FPS, пинга и единицы измерения плавно проявляются и сворачиваются за 140 мс в игре и предпросмотре. Цифры обновляются сразу, переключение подписей не перемещает нативное окно. Быстрая смена направления и уменьшение движения учитываются.
- HUD show and hide use the same 140 ms opacity fade. The window opens at its final position, without moving from placeholder coordinates or repeating Steam's pin transition.
- Late font loading cannot move the visible counter. Rapid toggles cancel stale reveals; delayed cleanup cannot close a replacement window.
- Settings controls use consistent 120 ms transitions. Dropdowns fade after placement; focus and Escape closing remain immediate.
- Windows reduced motion disables HUD and settings animations. Suspended compositor animations have bounded window cleanup.
- FPS and ping labels and units fade and collapse over 140 ms in-game and in the preview. Numeric updates remain immediate; label toggles do not move the native window. Rapid reversals and reduced motion are supported.

### Русский

- Ошибка, ожидание запуска или зависший ответ FPS больше не скрывают пинг и весь HUD. Запуск и чтение FPS отделены от обновления окна.
- Исправлены гонки при повторном запуске, смене игры и смене её PID: запоздалый ответ не останавливает новый сборщик.
- Статусы FPS и пинга отображаются отдельно. Пинг больше не маскирует отсутствие кадров статусом «работает»; вместо пустого FPS показан прочерк.
- При появлении окно ждёт готовности Steam API и доставки размеров. Закрытие отменяет отложенный показ предыдущего окна.
- Индикатор подстраивается под фактическую область окна при DPI 125–200% и последующих изменениях размера. Обновление цифр не вызывает изменение размеров.
- Ошибка загрузки встроенного шрифта сохраняет запасной шрифт; успешная поздняя загрузка подгоняет текст к уже выбранной области окна.
- Кеш DLL перенесён в `%LOCALAPPDATA%\FPSOverlayPlus\cache`; права записи в папку установки Steam больше не нужны. Unicode-пути и проверка точных байтов сохранены.
- Устранён конфликт ETW-сессий между загруженными сборками DLL. Исходная ошибка доступа Windows больше не заменяется другим кодом.
- Добавлены регрессии отказов и зависаний FPS, повторного показа, масштабирования, недоступных шрифтов и отдельных статусов на двух языках.
- Предпросмотр исключает папки сборки и артефактов из наблюдения за файлами, предотвращая сбой `EBUSY` при параллельной упаковке.

### English

- FPS startup failures, waiting states and stalled responses no longer hide ping or the whole HUD. FPS startup and reads run independently of display updates.
- Fixed retry, game-switch and PID-change races: late responses cannot stop a replacement collector.
- Separate FPS and ping statuses prevent live ping from masking missing frames. Unavailable FPS shows a dash instead of an empty display.
- Window presentation waits for the Steam bridge and delivered geometry. Closing cancels the previous window's pending reveal.
- The HUD fits the actual window viewport at 125–200% DPI and after subsequent resize events. Numeric updates do not resize the window.
- Bundled-font failures retain a fallback; a later successful load fits text within the existing window placement.
- The DLL cache now uses `%LOCALAPPDATA%\FPSOverlayPlus\cache`, removing the need to write to Steam's installation folder. Unicode paths and exact-byte checks are retained.
- Fixed ETW session collisions between loaded DLL builds and preservation of the original Windows access error.
- Added failure/stall, repeated-reveal, scaling, font-fallback and bilingual metric-status regressions.
- Preview file watching excludes build artifacts, preventing `EBUSY` during parallel packaging.

FPS still requires Windows ETW permission; an access failure is reported without disabling ping. Numeric ping depends on game-provided Steam diagnostics. A successful test of 0.1.1 on the reported second device is still pending.

## 0.1.0 — 2026-12-01

Первый публичный выпуск. / First public release.

### Русский

- Счётчик FPS на основе PresentMon/ETW в закреплённом игровом окне Steam.
- Автоматический выбор запущенной игры и процесса; приложения и инструменты Steam исключены.
- Необязательный пинг из сетевой диагностики Steam с проверкой AppID, соединения и свежести данных.
- FPS и пинг отдельно, вместе в одной строке либо друг над другом; собственные настройки оформления пинга.
- Полный английский и русский интерфейс, отдельный выбор языка, English по умолчанию.
- Восемь шрифтов; JetBrains Mono, Roboto Mono, Roboto Condensed и Tektur включены в пакет.
- Настройки цвета, размеров, насыщенности, прозрачности, фона, тени, угла и отступов; четыре набора оформления.
- Интервалы обновления 100/250/500 мс и усреднение FPS за 250 мс.
- Исправлено обрезание HUD, добавлены ограничение по экрану и уменьшение крупных компоновок.
- Меню плагина привязано к кнопке; выпадающие списки используют общую тему и поддерживают клавиатуру.
- Отключение, скрытие и выгрузка освобождают измерения и подписки.
- Native-библиотека загружается из путей с пробелами и Unicode; кэш различает содержимое сборок с одинаковым номером версии.

- Исправлена сборка из чистого клона; сервер предпросмотра обновлён до Vite 7.3.8.

Пинг зависит от поддержки игры; числовое значение в настоящем сетевом матче пока не проверено. Совместимость с каждым устройством и нулевая нагрузка не заявляются.

### English

- PresentMon/ETW FPS counter in a pinned Steam in-game overlay window.
- Automatic game and process discovery; Steam applications and tools are excluded.
- Optional ping from Steam network diagnostics, validated for the game, connection and data freshness.
- Separate FPS and ping displays, a shared row or a vertical stack, with independent ping styling.
- Complete English and Russian interfaces with a language tab and English as the default.
- Eight font families; JetBrains Mono, Roboto Mono, Roboto Condensed and Tektur are bundled.
- Color, size, weight, opacity, background, shadow, corner and offset settings, plus four appearance presets.
- 100/250/500 ms refresh intervals and a 250 ms FPS averaging window.
- Fixed HUD clipping, constrained positioning and proportional scaling for large layouts.
- Plugin menu anchored to its button; themed dropdowns with keyboard support.
- Disabling, hiding or unloading stops measurements and releases subscriptions.
- The native library loads from paths containing spaces and Unicode; the cache distinguishes binary contents even when the version number stays the same.

- Fixed clean-checkout builds and updated the preview server to Vite 7.3.8.

Ping depends on game support; a numeric value in a real online match has not yet been verified. Universal device compatibility and zero overhead are not claimed.
