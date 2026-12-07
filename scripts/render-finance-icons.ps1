$ErrorActionPreference = 'Stop'
$drawingAssembly = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\System.Drawing.dll'
Add-Type -AssemblyName System.Drawing

Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

public static class HVFFinanceIconRenderer {
    private static GraphicsPath Rounded(float x, float y, float w, float h, float r) {
        var path = new GraphicsPath();
        path.AddArc(x, y, 2 * r, 2 * r, 180, 90);
        path.AddArc(x + w - 2 * r, y, 2 * r, 2 * r, 270, 90);
        path.AddArc(x + w - 2 * r, y + h - 2 * r, 2 * r, 2 * r, 0, 90);
        path.AddArc(x, y + h - 2 * r, 2 * r, 2 * r, 90, 90);
        path.CloseFigure();
        return path;
    }

    public static void Render(string file, int size) {
        using (var bitmap = new Bitmap(size, size, PixelFormat.Format32bppArgb))
        using (var graphics = Graphics.FromImage(bitmap)) {
            graphics.Clear(Color.Transparent);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            graphics.CompositingQuality = CompositingQuality.HighQuality;
            graphics.InterpolationMode = InterpolationMode.HighQualityBicubic;
            graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
            graphics.ScaleTransform(size / 512f, size / 512f);

            using (var background = new LinearGradientBrush(new RectangleF(0, 0, 512, 512), Color.FromArgb(27, 83, 66), Color.FromArgb(16, 54, 45), LinearGradientMode.ForwardDiagonal))
            using (var shape = Rounded(0, 0, 512, 512, 116)) graphics.FillPath(background, shape);

            using (var coin = new SolidBrush(Color.FromArgb(215, 237, 155))) graphics.FillEllipse(coin, 337, 73, 106, 106);
            using (var pen = new Pen(Color.FromArgb(33, 79, 58), 12)) {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                graphics.DrawLine(pen, 370, 126, 410, 126);
                graphics.DrawLine(pen, 390, 106, 390, 146);
            }

            using (var paper = new LinearGradientBrush(new RectangleF(52, 145, 394, 293), Color.FromArgb(255, 253, 243), Color.FromArgb(232, 239, 220), LinearGradientMode.ForwardDiagonal))
            using (var body = Rounded(52, 145, 394, 293, 67)) graphics.FillPath(paper, body);

            using (var pen = new Pen(Color.FromArgb(198, 217, 197), 15)) {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                graphics.DrawLine(pen, 103, 177, 341, 177);
            }
            using (var pen = new Pen(Color.FromArgb(28, 87, 66), 15)) {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round;
                graphics.DrawLines(pen, new[] { new PointF(104, 330), new PointF(139, 330), new PointF(166, 299), new PointF(197, 317), new PointF(235, 265) });
                graphics.DrawLine(pen, 235, 265, 235, 279);
                graphics.DrawLine(pen, 235, 265, 249, 265);
            }
            using (var pen = new Pen(Color.FromArgb(169, 205, 181), 12)) {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                graphics.DrawLine(pen, 104, 365, 217, 365);
            }

            using (var lime = new SolidBrush(Color.FromArgb(215, 237, 155)))
            using (var pocket = Rounded(258, 227, 203, 143, 45)) graphics.FillPath(lime, pocket);
            using (var snap = new SolidBrush(Color.FromArgb(28, 87, 66))) graphics.FillEllipse(snap, 319, 285, 26, 26);
            using (var pen = new Pen(Color.FromArgb(170, 205, 121), 10)) {
                pen.StartCap = LineCap.Round; pen.EndCap = LineCap.Round;
                graphics.DrawLine(pen, 365, 298, 424, 298);
            }
            bitmap.SetResolution(96, 96);
            bitmap.Save(file, ImageFormat.Png);
        }
    }
}
'@ -ReferencedAssemblies $drawingAssembly

$iconRoot = Split-Path -Parent $PSScriptRoot
$targets = @(
    @{ Name = 'icon-192.png'; Size = 192 },
    @{ Name = 'icon-512.png'; Size = 512 },
    @{ Name = 'apple-touch-icon.png'; Size = 180 },
    @{ Name = 'apple-touch-icon-v3.png'; Size = 180 }
)

foreach ($target in $targets) {
    $path = Join-Path $iconRoot $target.Name
    $resolvedRoot = (Resolve-Path -LiteralPath $iconRoot).Path
    $resolvedParent = [System.IO.Path]::GetFullPath([System.IO.Path]::GetDirectoryName($path))
    if ($resolvedParent -ne $resolvedRoot) { throw 'Icon path is outside the application root.' }
    [HVFFinanceIconRenderer]::Render($path, $target.Size)
    Write-Output ("Rendered {0}x{0} {1}" -f $target.Size, $target.Name)
}
