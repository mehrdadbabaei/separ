# Draws the Separ icon (shield with "no" sign) in all sizes the extension needs.
#   powershell -ExecutionPolicy Bypass -File tools\make_icons.ps1
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$S = 512
$c1 = [Drawing.ColorTranslator]::FromHtml('#2dd4bf')   # top of the gradient (teal)
$c2 = [Drawing.ColorTranslator]::FromHtml('#0f5f73')   # bottom (petrol)

$bmp = New-Object Drawing.Bitmap $S, $S
$g = [Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = 'AntiAlias'
$g.Clear([Drawing.Color]::Transparent)

$shield = New-Object Drawing.Drawing2D.GraphicsPath
$shield.AddBezier(256,30, 330,76, 392,88, 444,92)
$shield.AddLine(444,92, 444,236)
$shield.AddBezier(444,236, 444,362, 362,436, 256,482)
$shield.AddBezier(256,482, 150,436, 68,362, 68,236)
$shield.AddLine(68,236, 68,92)
$shield.AddBezier(68,92, 120,88, 182,76, 256,30)
$shield.CloseFigure()

$brush = New-Object Drawing.Drawing2D.LinearGradientBrush (New-Object Drawing.Point 0,20), (New-Object Drawing.Point 0,490), $c1, $c2
$g.FillPath($brush, $shield)
# soft highlight on the left half
$g.SetClip($shield)
$g.FillRectangle((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(34, 255, 255, 255))), 0, 0, 256, 512)
$g.ResetClip()

# white "no" sign
$pen = New-Object Drawing.Pen ([Drawing.Color]::White), 38
$pen.StartCap = 'Round'; $pen.EndCap = 'Round'
$g.DrawEllipse($pen, 156, 148, 200, 200)
$g.DrawLine($pen, 186, 318, 326, 178)
$g.Dispose()

foreach ($n in 16, 32, 48, 128) {
  $b = New-Object Drawing.Bitmap $n, $n
  $gg = [Drawing.Graphics]::FromImage($b)
  $gg.InterpolationMode = 'HighQualityBicubic'; $gg.PixelOffsetMode = 'HighQuality'; $gg.SmoothingMode = 'AntiAlias'
  $gg.DrawImage($bmp, 0, 0, $n, $n)
  $b.Save((Join-Path $root "extension\icons\icon$n.png"), [Drawing.Imaging.ImageFormat]::Png)
  $gg.Dispose(); $b.Dispose()
}
$bmp.Save((Join-Path $root 'docs\images\icon512.png'), [Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
"Icons geschrieben."
