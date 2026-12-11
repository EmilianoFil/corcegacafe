'use strict';

/**
 * impresora.js — Manda los bytes ESC/POS a la comandera.
 *  - modo "windows": impresora instalada en Windows, por su nombre (USB).
 *  - modo "printer": impresora de red por IP:puerto (TCP 9100).
 */

const fs   = require('fs');
const os   = require('os');
const net  = require('net');
const path = require('path');
const { execFile } = require('child_process');

function enviarTCP(buffer, ip, puerto) {
    return new Promise((resolve, reject) => {
        const socket = new net.Socket();
        socket.setTimeout(10000);
        socket.connect(puerto, ip, () => { socket.write(buffer, () => { socket.end(); resolve(); }); });
        socket.on('timeout', () => { socket.destroy(); reject(new Error('La impresora no responde (TCP timeout)')); });
        socket.on('error',   (err) => reject(err));
    });
}

// Sends raw ESC/POS bytes to a Windows printer by its registered name.
// Uses PowerShell + P/Invoke into winspool.Drv so no native addons are needed.
// A diferencia de la versión anterior, revisa el resultado de cada llamada:
// si Windows no acepta los bytes, falla (y se reintenta) en vez de darlo por impreso.
function imprimirWindows(buffer, nombreImpresora) {
    const tmpFile = path.join(os.tmpdir(), `corcega_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.bin`);
    fs.writeFileSync(tmpFile, buffer);

    const psName = nombreImpresora.replace(/'/g, "''");
    const psPath = tmpFile.replace(/'/g, "''");

    const ps = `$ErrorActionPreference = 'Stop'
Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
public class RawPrint {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Ansi)]
    public class DocInfo {
        [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
    }
    [DllImport("winspool.Drv", EntryPoint = "OpenPrinterA",    CharSet = CharSet.Ansi, SetLastError = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool OpenPrinter(string n, out IntPtr h, IntPtr p);
    [DllImport("winspool.Drv", EntryPoint = "ClosePrinter",    CallingConvention = CallingConvention.StdCall)]
    public static extern bool ClosePrinter(IntPtr h);
    [DllImport("winspool.Drv", EntryPoint = "StartDocPrinterA", CharSet = CharSet.Ansi, SetLastError = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartDocPrinter(IntPtr h, int lv, [In, MarshalAs(UnmanagedType.LPStruct)] DocInfo di);
    [DllImport("winspool.Drv", EntryPoint = "EndDocPrinter",   CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndDocPrinter(IntPtr h);
    [DllImport("winspool.Drv", EntryPoint = "StartPagePrinter", CallingConvention = CallingConvention.StdCall)]
    public static extern bool StartPagePrinter(IntPtr h);
    [DllImport("winspool.Drv", EntryPoint = "EndPagePrinter",  CallingConvention = CallingConvention.StdCall)]
    public static extern bool EndPagePrinter(IntPtr h);
    [DllImport("winspool.Drv", EntryPoint = "WritePrinter",    SetLastError = true, CallingConvention = CallingConvention.StdCall)]
    public static extern bool WritePrinter(IntPtr h, IntPtr b, int n, out int w);
    public static void Send(string printer, string file) {
        IntPtr hPrinter;
        if (!OpenPrinter(printer, out hPrinter, IntPtr.Zero))
            throw new Exception("No se encuentra la impresora '" + printer + "' en Windows (error " + Marshal.GetLastWin32Error() + ")");
        try {
            var di = new DocInfo { pDocName = "Ticket Corcega", pOutputFile = null, pDataType = "RAW" };
            if (!StartDocPrinter(hPrinter, 1, di)) throw new Exception("StartDocPrinter fallo (error " + Marshal.GetLastWin32Error() + ")");
            try {
                StartPagePrinter(hPrinter);
                byte[] data = File.ReadAllBytes(file);
                IntPtr ptr = Marshal.AllocCoTaskMem(data.Length);
                try {
                    Marshal.Copy(data, 0, ptr, data.Length);
                    int written;
                    if (!WritePrinter(hPrinter, ptr, data.Length, out written) || written != data.Length)
                        throw new Exception("WritePrinter fallo (error " + Marshal.GetLastWin32Error() + ")");
                } finally { Marshal.FreeCoTaskMem(ptr); }
                EndPagePrinter(hPrinter);
            } finally { EndDocPrinter(hPrinter); }
        } finally { ClosePrinter(hPrinter); }
    }
}
'@
[RawPrint]::Send('${psName}', '${psPath}')`;

    return new Promise((resolve, reject) => {
        execFile('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', ps],
            { windowsHide: true, timeout: 30000 },
            (err, _stdout, stderr) => {
                try { fs.unlinkSync(tmpFile); } catch (_) {}
                if (err) reject(new Error(String(stderr || err.message).trim().split('\n')[0]));
                else resolve();
            }
        );
    });
}

/** Lista los nombres de las impresoras instaladas en Windows (para el panel) */
function listarImpresorasWindows() {
    return new Promise((resolve) => {
        if (process.platform !== 'win32') return resolve([]);
        execFile('powershell.exe',
            ['-NoProfile', '-NonInteractive', '-Command', 'Get-Printer | Select-Object -ExpandProperty Name'],
            { windowsHide: true, timeout: 20000 },
            (err, stdout) => resolve(err ? [] : String(stdout).split(/\r?\n/).map(s => s.trim()).filter(Boolean))
        );
    });
}

/**
 * @param {object} config — config.json
 * @returns {(buffer: Buffer) => Promise<void>}
 */
function crearImpresora(config) {
    const modo = config.modo || 'windows';
    if (modo === 'windows') {
        const nombre = config.nombreImpresora || 'TICKET';
        return { descripcion: `${nombre} (Windows)`, imprimir: (buf) => imprimirWindows(buf, nombre) };
    }
    const ip = config.printerIp, puerto = config.printerPort || 9100;
    return { descripcion: `${ip}:${puerto} (red)`, imprimir: (buf) => enviarTCP(buf, ip, puerto) };
}

module.exports = { crearImpresora, listarImpresorasWindows };
