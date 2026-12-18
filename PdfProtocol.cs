using System.Globalization;
using System.Text.Json;

namespace Desktop.Pdf;

public enum PdfCommand { Query = 0, Save = 1, Print = 2, Tools = 3 }
public enum PdfResult { Denied = -1, NotPdf = 0, Handled = 1 }

internal static class PdfProtocol
{
    public const string Method = "__oop.pdfCommand";

    internal static string OriginalName(string? url)
    {
        if (Uri.TryCreate(url, UriKind.Absolute, out var uri) &&
            uri.Scheme is "file" or "http" or "https" && uri.Segments.Length > 0)
        {
            // Windows file: URIs can turn escaped separators into new segments.
            // Validate the supplied leaf before relying on Uri's normalized path.
            var path = url.AsSpan();
            var end = path.IndexOfAny('?', '#');
            if (end >= 0) path = path[..end];
            var leaf = path[(path.LastIndexOf('/') + 1)..];
            if (leaf.Contains("%2f", StringComparison.OrdinalIgnoreCase) ||
                leaf.Contains("%5c", StringComparison.OrdinalIgnoreCase) || leaf.Contains('\\'))
                return "document.pdf";
            var name = Uri.UnescapeDataString(uri.Segments[^1]);
            if (name.Length > 4 && name.EndsWith(".pdf", StringComparison.OrdinalIgnoreCase) &&
                !name.Any(c => c is '/' or '\\' || char.IsControl(c)))
                return name;
        }
        return "document.pdf";
    }

    public static string Encode(PdfCommand command, long document) =>
        FormattableString.Invariant($"{(int)command}:{document}");

    public static bool TryDecode(string? value, out PdfCommand command, out long document)
    {
        command = default;
        document = 0;
        if (value is not { Length: >= 3 and <= 21 } || value[1] != ':' ||
            value[0] is < '0' or > '3' ||
            !long.TryParse(value.AsSpan(2), NumberStyles.None, CultureInfo.InvariantCulture, out document) ||
            document <= 0) return false;
        command = (PdfCommand)(value[0] - '0');
        return true;
    }

    public static PdfResult ParseReply(string? reply) => reply switch
    {
        "0" => PdfResult.NotPdf,
        "1" => PdfResult.Handled,
        _ => PdfResult.Denied
    };

    public static bool TryAuthorize(string? message, bool permitted, long currentDocument, out PdfCommand command)
    {
        command = default;
        return permitted && TryDecode(message, out command, out var expected) && currentDocument == expected;
    }

    // Older SDKs have no host command API. Only a confirmed non-PDF top frame may
    // fall through to webpage export or MHTML. Child PDF frames are irrelevant.
    public static PdfResult LegacyFrame(string? json, PdfCommand command)
    {
        if (string.IsNullOrEmpty(json)) return PdfResult.Denied;
        try
        {
            using var data = JsonDocument.Parse(json);
            var root = data.RootElement;
            if (root.TryGetProperty("result", out var result)) root = result;
            if (!root.TryGetProperty("frameTree", out var tree) || !tree.TryGetProperty("frame", out var frame)
                || !frame.TryGetProperty("mimeType", out var value) || value.GetString() is not { Length: > 0 } mime)
                return PdfResult.Denied;
            mime = mime.Split(';', 2)[0].Trim();
            if (mime.Length == 0) return PdfResult.Denied;
            if (!mime.Equals("application/pdf", StringComparison.OrdinalIgnoreCase) &&
                !mime.Equals("text/pdf", StringComparison.OrdinalIgnoreCase)) return PdfResult.NotPdf;
            return command == PdfCommand.Query ? PdfResult.Handled : PdfResult.Denied;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException)
        {
            return PdfResult.Denied;
        }
    }
}
