# Run from the repository root, after trailer.py and carrier.py.
param([Parameter(Mandatory=$true)][string]$footage)
$ErrorActionPreference='Stop'
$archon=Join-Path $footage 'Archon'
$movie=Join-Path $archon 'HUSH - BIO HAZARD.mp4'
ffmpeg -v error -y -i (Join-Path $archon 'Trailer/picture.mp4') -i (Join-Path $archon 'Trailer/Mix.wav') -map 0:v:0 -map 1:a:0 -metadata title="HUSH — BIO HAZARD" -metadata artist="Archon" -c:v copy -c:a aac -b:a 320k -movflags +faststart $movie
if ($LASTEXITCODE){exit 1}
ffmpeg -v error -y -i $movie -vf "scale=1536:644:flags=lanczos" -c:v libx264 -threads 6 -preset medium -crf 20 -maxrate 6200k -bufsize 9M -g 48 -c:a aac -b:a 192k -movflags +faststart 'public/archon/trailer.mp4'
if ($LASTEXITCODE){exit 1}
ffmpeg -v error -y -ss 14.85 -i 'public/video/signal.mp4' -frames:v 1 -vf "scale=1280:-2" -quality 91 'public/archon/hunter.webp'
if ($LASTEXITCODE){exit 1}
foreach($p in @(@("Listener-Crawler","crawler","3.85"),@("Crawler-Howler","howler","3.6"),@("Howler-Listener","listener","4.1"))){
  $src=Join-Path $archon ('Shots/'+$p[0]+'.mp4');$dest='public/archon/'+$p[1]
  ffmpeg -y -v error -i $src -vf "scale=1024:576:flags=lanczos,fps=30,eq=gamma=1.19:contrast=1.08:brightness=0.025" -c:v libx264 -crf 19 -threads 5 -preset fast -maxrate 3900k -bufsize 5M -g 60 -c:a aac -b:a 144k -movflags +faststart "$dest.mp4"
  if ($LASTEXITCODE){exit 1}
  ffmpeg -y -v error -ss $p[2] -i "$dest.mp4" -frames:v 1 -vf "scale=640:-2" -quality 93 "$dest.webp"
  if ($LASTEXITCODE){exit 1}
}
ffprobe -v error -show_entries stream=codec_name,width,height,duration,nb_frames -of compact $movie
Get-Item public/archon/*.mp4|Select-Object Name,Length
