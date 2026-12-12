// Fixed Windows Runtime OCR program. The only input is an image byte stream.
// Keep script text ASCII for Windows PowerShell 5.1. Never persist the image or recognized text.
export const RECOGNIZE_KOREAN = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$failure = 'runtime'
$source = $null
$stream = $null
$bitmap = $null
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $ocr = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $resultType = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
    $decoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $imageType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
    $await = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Length -eq 1 -and
        $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name.StartsWith('IAsyncOperation')
    } | Select-Object -First 1
    if (!$await) { throw 'runtime' }
    function Wait-ImageTask([object]$operation, [type]$result) {
        $method = $await.MakeGenericMethod([type[]]@($result))
        $task = $method.Invoke($null, [object[]]@($operation))
        return $task.GetAwaiter().GetResult()
    }

    $source = [System.IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($source)
    $source.Position = 0
    $signature = $source.ReadByte()
    $source.Position = 0
    $failure = 'language'
    $engine = $ocr::TryCreateFromLanguage($language::new('ko-KR'))
    if (!$engine -or $engine.RecognizerLanguage.LanguageTag -notmatch '^ko(?:-|$)') { throw 'language' }
    $failure = 'image'
    $stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($source)
    $codec = if ($signature -eq 137) { $decoderType::PngDecoderId } else { $decoderType::JpegDecoderId }
    $decoder = Wait-ImageTask ($decoderType::CreateAsync($codec,$stream)) $decoderType
    $bound = [Math]::Min(4096,[int]$ocr::MaxImageDimension)
    if ($decoder.FrameCount -ne 1 -or $decoder.PixelHeight -gt $bound -or $decoder.PixelWidth -gt $bound -or
        [long]$decoder.PixelHeight * [long]$decoder.PixelWidth -gt 12000000) { $failure = 'size'; throw 'size' }
    $bitmap = Wait-ImageTask ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) $imageType
    $failure = 'recognition'
    $recognized = Wait-ImageTask ($engine.RecognizeAsync($bitmap)) $resultType
    $output = [Text.StringBuilder]::new()
    $cut = $false
    foreach ($line in $recognized.Lines) {
        if ($output.Length -gt 0) { [void]$output.AppendLine() }
        [void]$output.Append($line.Text)
        if ($output.Length -gt 12000) {
            $output.Length = 12000
            if ([char]::IsHighSurrogate($output[11999])) { $output.Length = 11999 }
            $cut = $true
            break
        }
    }
    $receipt = @{ language=$engine.RecognizerLanguage.LanguageTag; text=$output.ToString(); partial=$cut }
} catch {
    $receipt = @{ error=$failure }
} finally {
    if ($bitmap) { try { $bitmap.Dispose() } catch {} }
    if ($stream) { try { $stream.Dispose() } catch {} }
    if ($source) { $source.Dispose() }
}
[Console]::Out.Write((ConvertTo-Json -InputObject $receipt -Compress))
`
