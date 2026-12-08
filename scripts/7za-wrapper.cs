// 7za wrapper: 在解压命令中注入 -snl-，避免 7-Zip 在 Windows 非管理员账户下
// 因缺少 SeCreateSymbolicLinkPrivilege 而无法创建 darwin 符号链接导致解压失败。
// 由 electron-builder 通过 SZA_PATH 调用（见 builder-util/out/util.js executeAppBuilder）。
// 用法：将本文件编译为 7za.exe，原 7za.exe 备份为 7za-real.exe，二者同目录。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;

public class Program
{
    static string Quote(string a)
    {
        // 用双引号包裹，转义内部双引号
        return "\"" + a.Replace("\"", "\\\"") + "\"";
    }

    public static int Main(string[] args)
    {
        string dir = Path.GetDirectoryName(System.Reflection.Assembly.GetExecutingAssembly().Location);
        string real = Path.Combine(dir, "7za-real.exe");

        var list = new List<string>(args);

        // 仅对解压命令注入 -snl-（把符号链接作为普通文件提取，跳过链接创建）
        bool isExtract = list.Count > 0 && (list[0] == "x" || list[0] == "e");
        if (isExtract && Environment.GetEnvironmentVariable("D7ZA_NO_SNL") != "1")
        {
            // 在命令名后插入 -snl-（若尚未存在）
            if (!list.Contains("-snl-"))
            {
                list.Insert(1, "-snl-");
            }
        }

        try
        {
            var logPath = Environment.GetEnvironmentVariable("D7ZA_WRAPPER_LOG");
            if (!string.IsNullOrEmpty(logPath))
            {
                File.AppendAllText(logPath,
                    DateTime.Now.ToString("o") + " EXTRACT=" + isExtract +
                    " ARGS=[" + string.Join(" ", args.Select(Quote)) + "]" + Environment.NewLine,
                    Encoding.UTF8);
            }
        }
        catch { /* 日志失败不影响转发 */ }

        var psi = new ProcessStartInfo
        {
            FileName = real,
            UseShellExecute = false,
            Arguments = string.Join(" ", list.Select(Quote)),
        };

        Process p;
        try
        {
            p = Process.Start(psi);
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("7za-wrapper: failed to start " + real + ": " + ex.Message);
            return 127;
        }

        p.WaitForExit();
        return p.ExitCode;
    }
}
