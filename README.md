# Figma Bridge for Codex

Локальный плагин Codex для работы с актуальными фреймами Figma через Codex Scripter. Он помогает выгружать фреймы в JSON, импортировать редактируемые копии и добавлять их фактические ID в названия.

## Установка

Из корня клонированного репозитория выполните:

```bash
codex plugin marketplace add .
codex plugin add figma-bridge@figma-bridge-plugins
```

Для работы нужен настроенный локальный мост с `figma.mjs` и плагин Codex Scripter в Figma Desktop. Откройте в Codex рабочую папку моста, запустите сервер командой `node figma.mjs serve` и подключите Codex Scripter. Затем вызовите навык `$figma-bridge`.

Например: «Выгрузи актуальный Fieldnotes и импортируй рядом редактируемую копию с ID в имени».
