# Установка / Installation

[Русский](#русский) · [English](#english)

## Русский

### Требования

- Windows 10/11 x64 и Steam.
- [Millennium](https://steambrew.app/) с поддержкой `.star`-плагинов.
- Steam Overlay включён в настройках Steam и в свойствах игры.
- Игра запускается через Steam и поддерживает его оверлей.
- Для FPS учётной записи нужен доступ к ETW. Режим только с пингом этого доступа не требует.

### Пакет

1. Скачайте [fps-overlay-plus.star](https://github.com/zxckurayami/FPSOverlayPlus/releases/latest/download/fps-overlay-plus.star).
2. Поместите файл в `<папка Steam>/millennium/plugins/`. Если Steam установлен в другое место, используйте его фактическую папку.
3. Перезапустите Steam, если Millennium ещё не обнаружил пакет. В разделе **Плагины** включите FPS Overlay+.
4. При первом запуске интерфейс английский. Русский выбирается во вкладке **Language**.
5. При первой установке счётчик FPS включён сразу. Если Windows запросит разрешение на настройку, подтвердите его. Перезагрузите устройство, если плагин попросит, и запускайте игру через Steam. Shift+Tab для появления счётчика не нужен.

Обновление: замените `.star` новым файлом и перезапустите плагин в Millennium. Сохранённые настройки сохраняются.

### Доступ к FPS

Плагин сам проверяет доступ и при необходимости запускает однократную настройку. Подтвердите стандартный запрос Windows. Затем, если показано **«Перезагрузите устройство перед использованием счётчика FPS»**, перезагрузите компьютер. После этого настройка повторно не требуется.

Ручные команды и дополнительные файлы для обычной установки не нужны. Steam и Millennium работают с обычными правами. Если доступ уже есть, запрос Windows и перезагрузка не понадобятся. Сохранённое отключение счётчика остаётся в силе при обновлении.

Если запрос Windows отменён, плагин не вызывает его снова при каждом запуске игры. Повторить настройку можно из сообщения в настройках плагина. На рабочем или учебном компьютере подтверждение может потребовать администратора устройства.

<details>
<summary>Дополнительная проверка доступа вручную</summary>

Скачайте [Enable-EtwAccess.ps1](https://github.com/zxckurayami/FPSOverlayPlus/releases/latest/download/Enable-EtwAccess.ps1) и откройте 64-битный Windows PowerShell в папке с файлом. Этот же скрипт находится в `tools/` исходников. Если Windows блокирует запуск скачанного файла, просмотрите его содержимое и снимите блокировку командой `Unblock-File -LiteralPath .\Enable-EtwAccess.ps1`.

Проверка без изменения прав:

```powershell
powershell -NoProfile -File .\Enable-EtwAccess.ps1
```

Если `CurrentTokenHasGroup` равен `false`, сохраните `UserSid` из этой проверки. Откройте 64-битный **Windows PowerShell от имени администратора** и явно передайте сохранённый SID:

```powershell
powershell -NoProfile -File .\Enable-EtwAccess.ps1 -Apply -UserSid '<UserSid вашей игровой учётной записи>'
```

Скрипт добавляет текущего пользователя в **Performance Log Users** по SID `S-1-5-32-559`, поэтому язык Windows не влияет на поиск группы. Затем **выйдите из учётной записи Windows и войдите снова**. Блокировка экрана и перезапуск Steam не обновляют токен сеанса.

Передача SID обязательна: учётная запись, подтверждающая повышение прав, может отличаться от игровой.

После нового входа повторная проверка должна показать `CurrentTokenHasGroup: true`. Скрипт не выходит из Windows автоматически, не устанавливает службу или драйвер.

Основания требования: [Microsoft StartTraceW](https://learn.microsoft.com/en-us/windows/win32/api/evntrace/nf-evntrace-starttracew) и [PresentMon: access denied](https://github.com/GameTechDev/PresentMon#user-access-denied).

</details>

### Другой компьютер

В `.star` уже включены native DLL и четыре дополнительных шрифта. Пакет не содержит пути к конкретной установке Steam, папке игры или PID: процесс находится заново по данным Steam. Node.js, Visual Studio и установка шрифтов для готового пакета не нужны. Начиная с 0.1.1 DLL извлекается в `%LOCALAPPDATA%\FPSOverlayPlus\cache`, поэтому право записи в папку Steam для неё не требуется.

На другом ПК установите Millennium и включите Steam Overlay. Плагин проверит доступ для пользователя этого компьютера самостоятельно. Подтвердите запрос Windows и перезагрузите устройство, если появится соответствующее сообщение. Настройки хранятся в Millennium на текущем устройстве.

Отображение использует окно Steam Overlay, а не внедрение DLL в игру. Если Steam Overlay не работает в игре, плагин также не сможет показать закреплённый индикатор. На реальном втором ПК поведение ещё не проверено; тесты разметки не подтверждают совместимость каждой конфигурации дисплея.

### Если показателей нет

| Симптом | Что проверить |
| --- | --- |
| Игра не определена | Запуск через Steam; в библиотеке объект должен быть игрой, не программой или сторонним ярлыком. |
| Ожидание оверлея | Работает ли обычный Shift+Tab в этой игре; включён ли Steam Overlay в её свойствах. |
| Плагин просит перезагрузку | Доступ уже настроен. Перезагрузите устройство, чтобы Windows применила его. |
| Настройка доступа отменена | Повторите настройку из сообщения плагина и подтвердите запрос Windows. |
| Нет доступа к запущенной игре | Перезапустите Steam и игру с обычными правами. Подробности доступны в сообщении плагина. |
| Пинг работает, FPS показывает «—» | Прочитайте отдельный статус FPS. В 0.1.1 отказ FPS не отключает пинг; «Ожидание кадров» означает, что свежих кадров ещё нет. |
| FPS появился не сразу | Дождитесь появления кадров игры; процесс и игровое окно могут появиться после лаунчера. |
| Вместо пинга «—» | Нужны активное соединение и поддерживаемая сетевая диагностика игры. В меню или без свежих данных это ожидаемо. |
| Индикатор временно не виден | Проверьте включение, временное скрытие и выбор FPS/пинга в настройках плагина. |

Если проблема остаётся, [создайте issue](https://github.com/zxckurayami/FPSOverlayPlus/issues/new/choose), указав версию Windows, Millennium, игру и сообщение из настроек. Не добавляйте Steam ID, адрес сервера и другие личные данные.

## English

### Requirements

- Windows 10/11 x64 and Steam.
- [Millennium](https://steambrew.app/) with `.star` plugin support.
- Steam Overlay enabled globally and in the game’s properties.
- A game launched through Steam that supports the Steam Overlay.
- ETW access for FPS measurement. Ping-only mode does not require it.

### Package

1. Download [fps-overlay-plus.star](https://github.com/zxckurayami/FPSOverlayPlus/releases/latest/download/fps-overlay-plus.star).
2. Place it in `<Steam folder>/millennium/plugins/`, using the actual Steam installation folder on your PC.
3. Restart Steam if Millennium has not discovered the package. Enable FPS Overlay+ in **Plugins**.
4. English is selected by default. Russian is available in the **Language** tab.
5. FPS is enabled on a new installation. If Windows asks for setup permission, approve it. Restart your device if prompted by the plugin, then launch a game through Steam. Opening Shift+Tab is not required.

To update, replace the `.star` file and restart the plugin in Millennium. Existing settings are retained.

### FPS access

The plugin checks access automatically and starts a one-time setup when needed. Approve the standard Windows prompt. If the plugin then says **“Restart your device before using the FPS counter”**, restart your computer. Setup is retained afterwards.

Normal installation needs no commands or extra files. Steam and Millennium run normally. If access is already available, neither a permission prompt nor a restart is needed. An existing saved choice to disable the counter is preserved during updates.

Cancelling the Windows prompt does not cause repeated prompts on every game launch. Use the action in the plugin's status message to try setup again. A work or school device may require its administrator's approval.

<details>
<summary>Advanced manual access check</summary>

Download [Enable-EtwAccess.ps1](https://github.com/zxckurayami/FPSOverlayPlus/releases/latest/download/Enable-EtwAccess.ps1) and open 64-bit Windows PowerShell in that folder. The same script is included in the source archive’s `tools/` folder. If Windows blocks the downloaded file, review its contents and run `Unblock-File -LiteralPath .\Enable-EtwAccess.ps1` to unblock it.

Check the current permissions without changing them:

```powershell
powershell -NoProfile -File .\Enable-EtwAccess.ps1
```

If `CurrentTokenHasGroup` is `false`, save `UserSid` from this check. Open 64-bit **Windows PowerShell as administrator** and pass that saved SID explicitly:

```powershell
powershell -NoProfile -File .\Enable-EtwAccess.ps1 -Apply -UserSid '<UserSid of your gaming account>'
```

The script adds the current user to **Performance Log Users** using SID `S-1-5-32-559`, independent of the Windows display language. Then **sign out of Windows and sign back in**. Locking the screen or restarting Steam does not refresh the session token.

Passing the SID is required: the account approving elevation may differ from the gaming account.

After signing back in, the check should report `CurrentTokenHasGroup: true`. The script does not sign you out automatically or install a service or driver.

Permission details: [Microsoft StartTraceW](https://learn.microsoft.com/en-us/windows/win32/api/evntrace/nf-evntrace-starttracew) and [PresentMon: access denied](https://github.com/GameTechDev/PresentMon#user-access-denied).

</details>

### Another PC

The `.star` includes its native DLL and four additional fonts. It contains no fixed Steam folder, game path or PID; the game process is discovered from Steam on each PC. Node.js, Visual Studio and font installation are unnecessary for the ready-made package. Since 0.1.1 the DLL is extracted to `%LOCALAPPDATA%\FPSOverlayPlus\cache`, so it does not require write access to Steam's installation folder.

On another PC, install Millennium and enable Steam Overlay. The plugin checks access for that device's user automatically. Approve the Windows prompt and restart only if the plugin asks. Settings are stored by Millennium on the current device.

The display uses a Steam Overlay window rather than injecting a DLL into the game. If the regular Steam Overlay does not work in a game, the plugin cannot display its pinned window either. A second physical PC has not yet been tested; layout tests do not verify every display configuration.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| No game detected | Launch through Steam; the library entry must be a game, not an application or non-Steam shortcut. |
| Waiting for overlay | Test normal Shift+Tab in the game and check Steam Overlay in its properties. |
| A restart is requested | Access has been configured. Restart your device so Windows applies it. |
| Access setup was cancelled | Retry setup from the plugin message and approve the Windows prompt. |
| The running game cannot be accessed | Restart Steam and the game with normal privileges. Technical details are available in the status message. |
| Ping works; FPS shows “—” | Read the separate FPS status. In 0.1.1 an FPS failure leaves ping available; “Waiting for frames” means no fresh frames are available yet. |
| FPS takes time to appear | Wait for the game to present frames; a launcher may appear before the actual game process. |
| Ping shows “—” | An active connection and supported game diagnostics are required. This is expected in menus or without fresh data. |
| Display is hidden | Check the main enable switch, temporary hiding, and the FPS/ping switches. |

If the problem remains, [open an issue](https://github.com/zxckurayami/FPSOverlayPlus/issues/new/choose) with Windows and Millennium versions, the game, and the status shown in settings. Omit Steam IDs, server addresses and other personal data.
