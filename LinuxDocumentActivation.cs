#if PDF_PANDA
using Browser.Core;
using Browser.Core.Utilities;
namespace Browser.Avalonia.Linux;
#else
using NomadBrowser.Core;
using NomadBrowser.Core.Utilities;
namespace NomadBrowser.Avalonia.Linux;
#endif

// Keep general web activation URL-only. The desktop file association and its
// single-instance handoff only accept existing local PDF and Markdown files.
internal static class LinuxDocumentActivation
{
    public static string? LaunchUrl(IEnumerable<string> args)
    {
        foreach (var arg in args)
        {
            if (ProgramArgs.ExtractLaunchUrl([arg]) is { } web) return web;
            if (LocalDocument(arg) is { } document) return document;
        }
        return null;
    }

    public static string? LocalDocument(string? target)
    {
        if (target is null || DesktopFileActivation.Normalize(target) is not { } normalized) return null;
        var uri = new Uri(normalized);
        if (uri.Query.Length != 0 || !Path.IsPathFullyQualified(uri.LocalPath) ||
            Path.GetExtension(uri.LocalPath).ToLowerInvariant() is not (".pdf" or ".md" or ".markdown") ||
            !File.Exists(uri.LocalPath)) return null;
        return normalized;
    }
}
