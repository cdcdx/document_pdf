using System.Text;

#if PDF_PANDA
namespace Browser.Web.Resources;
#else
namespace NomadBrowser.Browser.Resources;
#endif

internal static class PdfPreviewStatusPage
{
    public const string ContentSecurityPolicy =
        "default-src 'none'; style-src 'unsafe-inline'; " +
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

    public static byte[] BuildFailureUtf8(PdfPreviewStatus status, bool english = false)
    {
        var (code, zh, en) = status switch
        {
            PdfPreviewStatus.Encrypted => ("PDF_ENCRYPTED", "此 PDF 已加密，无法安全预览。", "This PDF is encrypted."),
            PdfPreviewStatus.Corrupt => ("PDF_CORRUPT", "此 PDF 已损坏或不完整，无法安全预览。", "This PDF is damaged or incomplete."),
            PdfPreviewStatus.Unsupported => ("PDF_UNSUPPORTED", "此 PDF 使用了不受支持的结构，无法安全预览。", "This PDF uses an unsupported document structure."),
            PdfPreviewStatus.TooLarge => ("PDF_OVERSIZE", "此 PDF 超过本地预览大小限制，无法安全预览。", "This PDF exceeds the preview size limit."),
            PdfPreviewStatus.PageLimit => ("PDF_PAGE_LIMIT", "此 PDF 超过 500 页的本地预览上限，无法安全预览。", "This PDF exceeds the 500-page preview limit."),
            _ => ("PDF_UNAVAILABLE", "此 PDF 当前不可用，无法安全预览。", "This PDF is currently unavailable."),
        };
        var title = english ? "PDF preview unavailable" : "PDF 无法预览";
        return Page(english, title, $"<main id=\"pdf-fallback\" data-code=\"{code}\"><h1>{title}</h1><p>{(english ? en : zh)}</p></main>");
    }

    public static byte[] BuildPreparingUtf8(bool english = false) =>
        Page(english, english ? "PDF preview" : "PDF 安全预览",
            $"<main id=\"pdf-preparing\">{(english ? "Preparing preview…" : "正在准备安全预览…")}</main>", refresh: true);

    // All content comes from the static catalogue. Never interpolate a path, URL or document data.
    private static byte[] Page(bool english, string title, string content, bool refresh = false) =>
        Encoding.UTF8.GetBytes($"<!doctype html><html lang=\"{(english ? "en" : "zh-CN")}\"><head><meta charset=\"utf-8\">" +
            "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">" +
            (refresh ? "<meta http-equiv=\"refresh\" content=\"1\">" : "") +
            $"<title>{title}</title>" +
            "<style>html,body{margin:0;min-height:100%;background:#111827;color:#f8fafc;font-family:system-ui,sans-serif}" +
            "body{display:grid;place-items:center}main{max-width:36rem;padding:2rem;text-align:center;color:#cbd5e1}" +
            "h1{font-size:1.25rem;color:#f8fafc}p{line-height:1.7}</style></head><body>" +
            content + "</body></html>");
}
