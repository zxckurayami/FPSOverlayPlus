# Changelog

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
