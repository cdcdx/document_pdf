using Desktop.Pdf;
using Xunit;
#if PDF_PANDA
using Browser.Avalonia.Linux;
using Browser.Core;
#else
using NomadBrowser.Avalonia.Linux;
using NomadBrowser.Core;
#endif

public class CommandTests
{
    [Theory]
    [InlineData("file:///tmp/%E6%96%87%20%E6%A1%A3.pdf#page=4", "文 档.pdf")]
    [InlineData("https://example.org/Book.PDF?id=34", "Book.PDF")]
    [InlineData("https://example.org/download?id=34", "document.pdf")]
    [InlineData("file:///a/..%2F..%5Cname.pdf", "document.pdf")]
    [InlineData("file:///a/x%5cname.pdf", "document.pdf")]
    [InlineData("file:///a/x%2fname.pdf", "document.pdf")]
    [InlineData("https://example.org/File.pdf?path=%2fdir%5c", "File.pdf")]
    [InlineData("file:///a/%00name.pdf", "document.pdf")]
    [InlineData("file:///a/file.pdf.exe", "document.pdf")]
    [InlineData(null, "document.pdf")]
    public void OriginalPdfUsesOnlyASafeLeafName(string? url, string expected)
        => Assert.Equal(expected, PdfProtocol.OriginalName(url));

    [Theory]
    [InlineData(PdfCommand.Query, 0)]
    [InlineData(PdfCommand.Save, 1)]
    [InlineData(PdfCommand.Print, 2)]
    [InlineData(PdfCommand.Tools, 3)]
    public void CommandsRequireTheExactCurrentDocument(PdfCommand input, int value)
    {
        var encoded = PdfProtocol.Encode(input, long.MaxValue);
        Assert.Equal($"{value}:{long.MaxValue}", encoded);
        Assert.True(PdfProtocol.TryDecode(encoded, out var command, out var document));
        Assert.Equal(input, command);
        Assert.Equal(long.MaxValue, document);
        Assert.False(PdfProtocol.TryAuthorize(encoded, false, document, out _));
        Assert.False(PdfProtocol.TryAuthorize(encoded, true, document - 1, out _));
        Assert.True(PdfProtocol.TryAuthorize(encoded, true, document, out var granted));
        Assert.Equal(input, granted);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("4:1")]
    [InlineData("-1:1")]
    [InlineData("1:-2")]
    [InlineData("3:0")]
    [InlineData("1:9223372036854775808")]
    [InlineData("1:2:3")]
    [InlineData("2:4\n")]
    public void InvalidRequestsAreDenied(string? message) =>
        Assert.False(PdfProtocol.TryDecode(message, out _, out _));

    [Fact]
    public void OnlyNotPdfMayFallThroughToWebSaveOrPrint()
    {
        Assert.Equal(PdfResult.NotPdf, PdfProtocol.ParseReply("0"));
        Assert.Equal(PdfResult.Handled, PdfProtocol.ParseReply("1"));
        foreach (var value in new[] { "-1", null, " ", "true", "2", "00" })
            Assert.Equal(PdfResult.Denied, PdfProtocol.ParseReply(value));
    }

    [Theory]
    [InlineData("application/pdf")]
    [InlineData("text/pdf")]
    [InlineData("APPLICATION/PDF; charset=binary")]
    public void OldKernelsCannotSavePdfAsWebArchive(string mime)
    {
        var frame = new { url = "https://host/document", mimeType = mime };
        var json = System.Text.Json.JsonSerializer.Serialize(new { result = new { frameTree = new { frame } } });
        Assert.Equal(PdfResult.Denied, PdfProtocol.LegacyFrame(json, PdfCommand.Save));
        Assert.Equal(PdfResult.Denied, PdfProtocol.LegacyFrame(json, PdfCommand.Print));
        Assert.Equal(PdfResult.Handled, PdfProtocol.LegacyFrame(json, PdfCommand.Query));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("{")]
    [InlineData("null")]
    [InlineData("{\"frameTree\":{\"frame\":{\"mimeType\":true}}}")]
    public void OldKernelMalformedResponseCannotAuthorizeAnArchive(string? json)
        => Assert.Equal(PdfResult.Denied, PdfProtocol.LegacyFrame(json, PdfCommand.Save));

    [Fact]
    public void EmbeddedDocumentOrPdfSuffixDoesNotTurnWebPageIntoPdf()
    {
        const string json = """{"frameTree":{"frame":{"url":"https://host/looks.pdf","mimeType":"text/html"},"childFrames":[{"frame":{"mimeType":"application/pdf"}}]}}""";
        Assert.Equal(PdfResult.NotPdf, PdfProtocol.LegacyFrame(json, PdfCommand.Save));
        Assert.Equal(PdfResult.Denied, PdfProtocol.LegacyFrame("{}", PdfCommand.Save));
    }

    [Theory]
    [InlineData(".PDF")]
    [InlineData(".md")]
    [InlineData(".MarkDown")]
    public void LinuxPickerTargetSurvivesActivationWithoutWeakeningWebUrls(string extension)
    {
        var folder = Directory.CreateTempSubdirectory("pdf-tests-");
        try
        {
            string path = Path.Combine(folder.FullName, "空 格 # 100%" + extension);
            File.WriteAllText(path, "%PDF-1.7");
            var url = new Uri(path).AbsoluteUri;
            Assert.Null(ProgramArgs.ExtractLaunchUrl([url]));
            Assert.Equal(url, LinuxDocumentActivation.LaunchUrl(["--incognito", path]));
            Assert.Equal(url, LinuxDocumentActivation.LaunchUrl([url]));
            Assert.Null(LinuxDocumentActivation.LaunchUrl([url + "?query=1"]));
            var payload = LinuxActivationMessage.Encode(url);
            Assert.Equal(url, LinuxActivationMessage.Decode(payload));
            File.Delete(path);
            Assert.Null(LinuxDocumentActivation.LaunchUrl([url]));
            Assert.Null(LinuxActivationMessage.Decode(payload));
            Directory.CreateDirectory(path);
            Assert.Null(LinuxDocumentActivation.LaunchUrl([path]));
            Assert.Empty(LinuxActivationMessage.Encode(url));
            var text = Path.ChangeExtension(path, ".txt");
            File.WriteAllText(text, "regular text");
            Assert.Empty(LinuxActivationMessage.Encode(text));
        }
        finally { folder.Delete(true); }
    }

    [Theory]
    [InlineData("file://other-host/private.pdf")]
    [InlineData("file://other-host/document.md")]
    [InlineData("relative.markdown")]
    [InlineData("file:///etc/passwd")]
    [InlineData("data:application/pdf,xxx")]
    [InlineData("javascript:void(0)")]
    [InlineData("relative.pdf")]
    public void LinuxActivationRejectsNonlocalOrUnselectedFiles(string path)
    {
        Assert.Null(LinuxDocumentActivation.LaunchUrl([path]));
        Assert.Empty(LinuxActivationMessage.Encode(path));
    }
}
