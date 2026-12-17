# BIO HAZARD

Вывеска для Archon и главного меню. Из папки `tools/cinema` запусти команды в PowerShell. Нужны Blender 5.3 с Cycles OptiX, шрифт Impact, Python с NumPy и OpenCV, FFmpeg с libx264 и libvpx-vp9.

```powershell
$blender = 'C:\Program Files\Blender Foundation\Blender 5.3\blender.exe'
& $blender -b --factory-startup --python-exit-code 1 --python bio.py -- Bio 1600 24 all 0 143
& $blender -b --factory-startup --python-exit-code 1 --python bio.py -- Bio-Master 1600 24 save
& $blender -b --factory-startup --python-exit-code 1 --python bio.py -- Matte 1120 8 all 0 143
py -3.12 sign.py
cd ../..
py -3.12 tools/cinema/archon.py sign forest
```

Первая команда отрисует 144 кадра, вторая сохранит редактируемую сцену с ключами в `Bio-Master.blend`. Свет вокруг трубок добавляется в `sign.py`. Он записывает шестисекундный цикл и постер в `public/archon`. Кадр 144 совпадает с начальной позицией, в видео он опущен.

Для лаунчера и меню нужен `sign.webm` с альфа-каналом. Маска Matte сохраняет непрозрачными металл и провода. Постер `sign.webp` используется в режиме без движения. `forest.mp4` состоит из пяти отрезков Depot и Signal с наплывами по 36 кадров, в том числе через границу цикла. Рендер `bio.mp4` на чёрном фоне служит исходником для трейлера.

## Трейлер обновления

Монтаж на 1296 кадров, 24 кадра/с. Команды выполняются из корня проекта. Понадобятся также Pillow, SciPy, Windows со шрифтами из `trailer.py` и локальный архив исходных съёмок. В архиве должны быть `Clips`, `Motion/Clips`, `Atlas/Clips`, звук из `Hunt/Cinema` и `Archon/Shots` с записями Listener-Crawler, Crawler-Howler, Howler-Listener и Claws. Это постановочные ракурсы локального матча с отключённым HUD. Список сцен, таймкоды и цветокоррекция заданы в `trailer.py`. В `carrier.py` синтезируется музыка и подмешиваются звуки съёмок.

```powershell
$footage = 'D:\Footage'
py -3.12 tools/cinema/trailer.py $footage
py -3.12 tools/cinema/carrier.py $footage
./tools/cinema/deliver.ps1 $footage
```

В архиве появится `Archon/HUSH - BIO HAZARD.mp4` (1920×804, AAC, 48 кГц). Скрипт также обновляет облегчённый трейлер, обложку и три коротких клипа в `public/archon`. Сборка игры берёт готовые файлы. Мастера, контактный лист и WAV остаются в `Archon/Trailer`.

## Зелёная фара HUSH

Модель кнопки в Archon состоит из металлического обода, уплотнителя, стеклянных призм, отражателя и нити накала. Cycles рендерит три состояния. В папке `tools/cinema` выполни команды после назначения `$blender` выше.

```powershell
& $blender -b --factory-startup --python-exit-code 1 --python hushLamp.py -- Lamp 1120 96 0 6 24
foreach ($frame in @('0000','0006','0024')) {
  ffmpeg -y -i "Lamp/$frame.png" -lossless 0 -q:v 96 -pix_fmt yuva420p "../../public/archon/lens-$frame.webp"
}
```

В `src/launcher/hushLamp.js` шейдер WebGL 2 меняет яркость и положение отражения только во время взаимодействия. При недоступном WebGL остаётся CSS-переход. Вариант фары предусмотрен только для HUSH в библиотеке и магазине. Надпись берётся из локализации.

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
