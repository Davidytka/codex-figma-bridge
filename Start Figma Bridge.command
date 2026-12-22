#!/bin/zsh

cd -- "${0:A:h}" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

if ! command -v node >/dev/null 2>&1; then
  print -u2 "Установите Node.js 20 или новее и снова откройте этот файл."
  [[ -t 0 ]] && read "?Нажмите Enter, чтобы закрыть окно. "
  exit 1
fi

if node figma.mjs status 2>/dev/null; then
  print "Локальный мост Figma уже запущен."
  [[ -t 0 ]] && read "?Нажмите Enter, чтобы закрыть это окно. "
  exit 0
fi

exec node figma.mjs serve
