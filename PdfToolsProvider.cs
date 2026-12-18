using System.Buffers;
using System.IO.Compression;
using System.Runtime.InteropServices;
using Desktop.Pdf;

namespace Arupa;

public sealed partial class ArupaKernel
{
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)]
    private delegate nuint ReadPdfToolsCallback(IntPtr user, IntPtr destination, nuint capacity);

    [StructLayout(LayoutKind.Sequential)]
    private struct PdfToolsProvider
    {
        public nuint StructSize;
        public uint Version;
        public nuint ByteCount;
        [MarshalAs(UnmanagedType.LPStr)] public string Sha256Hex;
        public IntPtr Read;
        public IntPtr User;
    }

    [DllImport(Interop.Dll, CallingConvention = CallingConvention.Cdecl)]
    private static extern int arupa_kernel_register_pdf_tools(IntPtr kernel, in PdfToolsProvider provider);

    // The function pointer is borrowed until kernel shutdown. No view or
    // document is captured. Older SDKs keep their own viewer unchanged.
    private static readonly ReadPdfToolsCallback PdfToolsReader = ReadPdfTools;

    internal void RegisterPdfTools()
    {
        if (!Supports("pdf.tools.provider.v1")) return;
        var provider = new PdfToolsProvider
        {
            StructSize = (nuint)Marshal.SizeOf<PdfToolsProvider>(),
            Version = PdfToolsManifest.Version,
            ByteCount = PdfToolsManifest.Size,
            Sha256Hex = PdfToolsManifest.Sha256,
            Read = Marshal.GetFunctionPointerForDelegate(PdfToolsReader),
        };
        if (arupa_kernel_register_pdf_tools(_handle, in provider) != 1)
            Console.Error.WriteLine("[pdf] Viewer tools registration rejected. Using native controls.");
    }

    // Called once on the native UI thread for the first eligible document.
    // Read only the application assembly, never a path supplied by the page.
    private static nuint ReadPdfTools(IntPtr user, IntPtr destination, nuint capacity)
    {
        try
        {
            if (destination == IntPtr.Zero || capacity != PdfToolsManifest.Size || capacity > 1024 * 1024)
                return 0;
            using var resource = typeof(PdfToolsManifest).Assembly.GetManifestResourceStream("PdfTools.Viewer.js.br");
            if (resource == null || resource.Length is <= 0 or > 2 * 1024 * 1024)
                throw new InvalidDataException();
            var encoded = new byte[(int)resource.Length];
            resource.ReadExactly(encoded);
            var script = new byte[PdfToolsManifest.Size];
            using var decoder = new BrotliDecoder();
            if (decoder.Decompress(encoded, script, out int consumed, out int written) != OperationStatus.Done ||
                consumed != encoded.Length || written != script.Length)
                throw new InvalidDataException();
            Marshal.Copy(script, 0, destination, written);
            return (nuint)written;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[pdf] Viewer tools unavailable ({ex.GetType().Name}). Using native controls.");
            return 0;
        }
    }
}
