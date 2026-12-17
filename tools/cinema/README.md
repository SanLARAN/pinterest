# Последний сигнал

Генератор четырёх сцен и трёх роликов для первого уровня. В игру входят готовые MP4 в `public/video`. Весь монтаж идёт в 24 кадра в секунду, первый кадр имеет номер 0. Для сборки игры Blender не требуется.

## Сцены

Воспроизвести на Windows с Blender 5.3, Cycles OptiX, шрифтами Arial и Consolas. Открой PowerShell в `tools/cinema`. Команды создают новые файлы в этой папке, повторный запуск перезапишет результаты. Для пробных кадров после числа сэмплов укажи номера кадров вместо `all` и границ диапазона.

```powershell
$blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
& $blender -b --factory-startup --python-exit-code 1 --python shoot.py -- Depot 1728 8 all 0 160
& $blender -b --factory-startup --python-exit-code 1 --python shoot.py -- Gate 1728 9 all 0 397
& $blender -b --factory-startup --python-exit-code 1 --python shoot.py -- Radio 1728 13 all 0 215
& $blender -b --factory-startup --python-exit-code 1 --python shoot.py -- Forest 1728 12 all 0 143
foreach ($item in @{Depot=8;Gate=9;Radio=13;Forest=12}.GetEnumerator()) {
    & $blender -b --factory-startup --python-exit-code 1 --python shoot.py -- "$($item.Key)-Master" 1728 $item.Value save
}
& $blender -b --factory-startup --python-exit-code 1 --python verify.py
```

Редактируемые проекты с ключами имеют суффикс `-Master.blend`. Камеры и фокус можно править в Blender. При повторном рендере из редактора направь PNG в одноимённую папку без суффикса.

## Монтаж

Установи NumPy, SciPy, OpenCV для Python 3.12 и FFmpeg с libx264. Первые 120 кадров Gate и Radio попадают в пролог, остальное в финал. За рацией в прологе следует Forest. В гараже звук воспроизводится движком после посадки. Для отдельного просмотра цепочки сцен есть своя стереодорожка.

```powershell
py -3.12 score.py
py -3.12 finish.py depot signal reply
ffmpeg -f concat -safe 0 -i negative.txt -i mix.wav -map 0:v -map 1:a -c:v copy -c:a aac -b:a 224k -movflags +faststart LastSignal.mp4
```

После просмотра перенеси `depot.mp4`, `signal.mp4` и `reply.mp4` в `public/video`. Если поменяешь длительность, проверь границы сцен в `garage.js`, `departure.js`, `intro.js` и `escape.js`.
