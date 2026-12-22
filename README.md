# Figma Bridge для Codex

Этот проект связывает Codex с Figma Desktop. Codex отправляет команды локальному мосту, а плагин Codex Scripter выполняет их через Figma Plugin API. В репозитории есть мост, исходники плагина Figma и навык `$figma-bridge` для Codex.

## Установка на другом компьютере

Нужны Figma Desktop, Node.js 22 или новее, GitHub CLI и доступ к приватному репозиторию. Для установки навыка также нужен Codex CLI.

1. Войдите в GitHub через `gh auth login`, клонируйте репозиторий и соберите плагин.

   ```bash
   gh repo clone Davidytka/codex-figma-bridge
   cd codex-figma-bridge
   npm run setup
   ```

   Сборка создаст локальные ключи и подготовит `.bridge/codex-scripter/manifest.json`.

2. Запустите мост из папки проекта и оставьте терминал открытым.

   ```bash
   npm start
   ```

3. Откройте редактируемый файл в Figma Desktop. Выберите **Plugins → Development → Import plugin from manifest** и укажите `.bridge/codex-scripter/manifest.json`. В диалоге macOS можно ввести полный путь через `⌘⇧G`.

4. Запустите **Codex Scripter** через меню Figma. В панели появится «Мост подключён». Проверьте подключение из второго терминала.

   ```bash
   node figma.mjs status
   ```

5. Подключите навык Codex из этой же папки.

   ```bash
   codex plugin marketplace add .
   codex plugin add figma-bridge@figma-bridge-plugins
   ```

   В новом чате Codex из папки проекта попробуйте: `$figma-bridge выгрузи выделенный фрейм и импортируй рядом редактируемую копию с ID в имени`.

## Автоподключение на macOS

Установите инструменты командной строки Xcode и соберите вспомогательное приложение под архитектуру своего Mac.

```bash
npm run build:macos
node figma.mjs connect
```

При первом обращении macOS может потребовать разрешение для `macos/Figma Bridge Control.app`. В macOS 27.3 откройте «Конфиденциальность и безопасность → System & App Protection Override → Add», выберите приложение, затем через **Choose Apps** разрешите управление Figma. На более ранних версиях используйте «Универсальный доступ». [Настройки доступа macOS](https://support.apple.com/en-us/149699)

После этого мост может запустить Codex Scripter через системное меню Figma при отсутствии сессии. Команда `node figma.mjs connect LINK` также принимает ссылку на нужный файл. На Windows откройте Codex Scripter из меню Figma после запуска моста.

## Команды

| Команда | Результат |
|---|---|
| `node figma.mjs status` | Показывает подключённую страницу и состояние моста. |
| `node figma.mjs selection` | Возвращает ID, имена и размеры выделенных слоёв. |
| `node figma.mjs pages` | Показывает страницы файла и их ID. |
| `node figma.mjs page 0:1` | Переключает страницу по ID. |
| `node figma.mjs layers [PARENT_ID]` | Показывает слои текущей страницы или дочерние слои по ID родителя. |
| `node figma.mjs select 1:2` | Выделяет слой по ID. |
| `node figma.mjs focus 1:2` | Выделяет слой и показывает его в области просмотра. |
| `node figma.mjs rename 1:2 "Новое имя"` | Переименовывает слой по ID. |
| `node figma.mjs export exports/frame.json [FRAME_ID]` | Выгружает указанный или единственный выделенный фрейм в JSON. |
| `node figma.mjs layout examples/landing.json --with-id` | Вставляет редактируемый макет и добавляет фактический ID в имя. |
| `node figma.mjs svg icon.svg` | Вставляет SVG как слои Figma. |
| `node figma.mjs image preview.png` | Вставляет изображение как заливку слоя. |

После правок в Figma повторный `export` обновляет JSON текущим содержимым фрейма. Команда `layout` создаёт копию из JSON. Для размещения рядом с исходником задайте координаты `x` и `y` корневого фрейма.

Фреймы, прямоугольники, эллипсы и текст импортируются как соответствующие слои. Компоненты и экземпляры становятся фреймами, Auto Layout превращается в фиксированное размещение, а прочие фигуры экспортируются как SVG. Такие преобразования записываются в `exportNotes`. Размер экспорта ограничен 16 МиБ.

Мост доступен по `http://localhost:47823`. Ключи и собранный плагин лежат в локальной папке `.bridge/`. Если плагин показывает `Failed to fetch`, проверьте состояние моста. Если команда завершилась по тайм-ауту после передачи её плагину, проверьте холст перед повтором.

Codex Scripter основан на [Scripter Рамуса Андерссона](https://github.com/rsms/scripter). Исходники форка и [лицензия MIT](codex-scripter/LICENSE) находятся в папке `codex-scripter`.
