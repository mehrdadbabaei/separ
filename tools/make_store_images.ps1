# Builds the Chrome Web Store images (1280x800 screenshots, 440x280 promo tile)
# from raw screenshots of the extension pages.
#   powershell -ExecutionPolicy Bypass -File tools\make_store_images.ps1 -Shots <folder with raw shots>
param([Parameter(Mandatory)] [string]$Shots)
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'docs\images'
$icon = [Drawing.Image]::FromFile((Join-Path $out 'icon512.png'))
$teal1 = [Drawing.ColorTranslator]::FromHtml('#0f766e')
$teal2 = [Drawing.ColorTranslator]::FromHtml('#0b3d4a')

function New-Background($w, $h) {
  $b = New-Object Drawing.Bitmap $w, $h
  $g = [Drawing.Graphics]::FromImage($b)
  $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'; $g.TextRenderingHint = 'AntiAliasGridFit'
  $br = New-Object Drawing.Drawing2D.LinearGradientBrush (New-Object Drawing.Point 0,0), (New-Object Drawing.Point $w,$h), $teal1, $teal2
  $g.FillRectangle($br, 0, 0, $w, $h)
  return $b, $g
}

function Rounded($x, $y, $w, $h, $r) {
  $p = New-Object Drawing.Drawing2D.GraphicsPath
  $p.AddArc($x, $y, $r, $r, 180, 90); $p.AddArc($x + $w - $r, $y, $r, $r, 270, 90)
  $p.AddArc($x + $w - $r, $y + $h - $r, $r, $r, 0, 90); $p.AddArc($x, $y + $h - $r, $r, $r, 90, 90)
  $p.CloseFigure(); return $p
}

# Screenshot with title on the left and the (scaled) page image on the right
function Make-Shot($file, $title, $text, $raw, $maxW, $maxH) {
  if (-not (Test-Path $raw)) { "  $file übersprungen (keine Aufnahme)"; return }  # only rebuild what was captured
  $b, $g = New-Background 1280 800
  $g.DrawImage($icon, 64, 64, 64, 64)
  $g.DrawString('Separ', (New-Object Drawing.Font 'Segoe UI', 26, ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)), [Drawing.Brushes]::White, 140, 78)
  $tf = New-Object Drawing.Font 'Segoe UI', 44, ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)
  $g.DrawString($title, $tf, [Drawing.Brushes]::White, (New-Object Drawing.RectangleF 64, 200, 400, 260))
  $sf = New-Object Drawing.Font 'Segoe UI', 21, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)
  $g.DrawString($text, $sf, (New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(225, 255, 255, 255))), (New-Object Drawing.RectangleF 64, 470, 390, 260))

  $img = [Drawing.Image]::FromFile($raw)
  $scale = [Math]::Min($maxW / $img.Width, $maxH / $img.Height)
  $w = [int]($img.Width * $scale); $h = [int]($img.Height * $scale)
  $x = 500 + [int]((716 - $w) / 2); $y = [int]((800 - $h) / 2)
  # shadow + rounded card
  $g.FillPath((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(70, 0, 0, 0))), (Rounded ($x + 8) ($y + 12) $w $h 28))
  $clip = Rounded $x $y $w $h 28
  $g.SetClip($clip); $g.DrawImage($img, $x, $y, $w, $h); $g.ResetClip()
  $img.Dispose()
  $b.Save((Join-Path $out $file), [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()
  "  $file"
}

Make-Shot 'screenshot-1-popup.png' 'Blocks ads, trackers and popups' "One click to switch off a site, pause, pick an element or open the assistant." (Join-Path $Shots 'popup.png') 380 720
Make-Shot 'screenshot-2-fix.png' 'Fixes broken sites in seconds' "The assistant finds the one rule that breaks a site and only allows exactly that. Ads stay blocked." (Join-Path $Shots 'fix.png') 470 720
Make-Shot 'screenshot-3-addresses.png' 'See everything a page loads' "Suspicious addresses are marked. Block or allow them with one click." (Join-Path $Shots 'requests.png') 700 700
Make-Shot 'screenshot-4-popup-killer.png' 'Pop-up killer' "Recognizes pop-up ads with made-up names, closes them instantly and blocks them for good." (Join-Path $Shots 'opt-popups.png') 700 700
Make-Shot 'screenshot-5-protection.png' 'Phishing and malware protection' "Dangerous sites are stopped with a clear warning. Filter lists update themselves every week." (Join-Path $Shots 'blocked.png') 700 700

# Small promo tile 440x280
$b, $g = New-Background 440 280
$g.DrawImage($icon, 40, 70, 140, 140)
$g.DrawString('Separ', (New-Object Drawing.Font 'Segoe UI', 44, ([Drawing.FontStyle]::Bold), ([Drawing.GraphicsUnit]::Pixel)), [Drawing.Brushes]::White, 196, 82)
$g.DrawString("Ad blocker with`npop-up killer", (New-Object Drawing.Font 'Segoe UI', 20, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)), [Drawing.Brushes]::White, 200, 146)
$b.Save((Join-Path $out 'promo-small-440x280.png'), [Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $b.Dispose()
"  promo-small-440x280.png"

$icon.Dispose()
"Fertig."

