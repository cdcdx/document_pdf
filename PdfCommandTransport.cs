using Desktop.Pdf;

#if PDF_PANDA
namespace Browser.Kernel;
#else
namespace NomadBrowser.Kernel;
#endif

public sealed partial class OopKernelTransport
{
    // Private data RPC, never forwarded from a page's CDP request.
    public async Task<PdfResult> ExecutePdfCommandAsync(PdfCommand command, long document, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        if (!Capabilities.NativePdfViewer) return PdfResult.NotPdf;
        var generation = ConnectionGeneration;
        if (document <= 0 || Nav.DocumentGeneration != document) return PdfResult.Denied;
        var reply = await DataRequestAsync(PdfProtocol.Method, PdfProtocol.Encode(command, document),
            5000, generation).WaitAsync(token).ConfigureAwait(false);
        return generation == ConnectionGeneration && Nav.DocumentGeneration == document
            ? PdfProtocol.ParseReply(reply) : PdfResult.Denied;
    }
}
