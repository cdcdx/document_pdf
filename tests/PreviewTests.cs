using System.Text;
using Xunit;
#if PDF_PANDA
using Browser.Web.Resources;
#else
using NomadBrowser.Browser.Resources;
#endif

public class PreviewTests
{
    [Theory]
    [InlineData(PdfPreviewStatus.Encrypted, "PDF_ENCRYPTED", "encrypted")]
    [InlineData(PdfPreviewStatus.Corrupt, "PDF_CORRUPT", "damaged")]
    [InlineData(PdfPreviewStatus.Unsupported, "PDF_UNSUPPORTED", "unsupported")]
    [InlineData(PdfPreviewStatus.TooLarge, "PDF_OVERSIZE", "size limit")]
    [InlineData(PdfPreviewStatus.PageLimit, "PDF_PAGE_LIMIT", "500-page")]
    [InlineData(PdfPreviewStatus.Unavailable, "PDF_UNAVAILABLE", "unavailable")]
    public void ReadOnlyFallbackPreservesStatusWithoutDocumentData(PdfPreviewStatus status, string code, string label)
    {
        var zh = Encoding.UTF8.GetString(PdfPreviewStatusPage.BuildFailureUtf8(status));
        var en = Encoding.UTF8.GetString(PdfPreviewStatusPage.BuildFailureUtf8(status, english: true));
        Assert.Contains("lang=\"zh-CN\"", zh);
        Assert.Contains("lang=\"en\"", en);
        Assert.Contains(label, en);
        foreach (var page in new[] { en, zh })
        {
            Assert.Contains(code, page);
            Assert.DoesNotContain("<script", page);
            Assert.DoesNotContain("refresh", page);
        }
    }

    [Fact]
    public void PreparingPreviewRefreshesInTheChosenLanguage()
    {
        var en = Encoding.UTF8.GetString(PdfPreviewStatusPage.BuildPreparingUtf8(english: true));
        Assert.Contains("Preparing preview", en);
        Assert.Contains("refresh", en);
        Assert.Contains("正在准备安全预览", Encoding.UTF8.GetString(PdfPreviewStatusPage.BuildPreparingUtf8()));
    }
}
