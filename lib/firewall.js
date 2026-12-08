'use strict';

/**
 * Windows 防火墙自检 / 放行
 *
 * 背景：Electron 应用首次监听端口时，Windows 会弹「允许访问」对话框把他拦在外面，
 * 而用户一旦点了「取消」，系统就会针对 **那个可执行文件的完整路径** 写入一条 Block 规则。
 * 便携版（portable）每次运行都会解压到 %TEMP% 下不同的随机目录，于是：
 *   - 每次运行路径都不一样 → 旧规则对不上新路径；
 *   - 一旦某次被拒，那条 Block 规则会长期存在，而大部分用户根本不知道去哪删。
 * 结果就是「电脑上一切正常（本机访问不走防火墙），手机连不上」。
 *
 * 这里通过 Windows 防火墙的 COM 接口（HNetCfg.FwPolicy2）在**不需要管理员权限**的前提下
 * 读出当前进程路径相关的入站规则，判断当前网络配置下是否会拦截；
 * 需要放行时再用 UAC 提权执行 netsh 添加 Allow 规则并删除对应的 Block 规则。
 *
 * 注意：非 Windows 平台全部返回 unsupported，调用方不应据此阻塞主流程。
 */

const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_WIN = process.platform === 'win32';
const PS = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32',
  'WindowsPowerShell',
  'v1.0',
  'powershell.exe'
);

const TIMEOUT = 15000;

/**
 * 把 JS 字符串转成 PowerShell 单引号字面量。
 * 注意不能用 JSON.stringify：PowerShell 里反斜杠不是转义符，`"C:\\a"` 会原样保留两个反斜杠，
 * 导致路径永远匹配不上。单引号字符串里只需把 ' 变成 ''。
 */
function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

/**
 * 把脚本写成临时 .ps1 再执行，避免命令行引号转义问题。
 * 脚本里的 `__OUTFILE__` 会被替换成一个随机文件名，PowerShell 把 JSON 结果写进去，
 * 由这里读完再删掉。
 */
function runPowerShell(template, timeout = TIMEOUT) {
  return new Promise((resolve) => {
    if (!IS_WIN) return resolve({ ok: false, error: 'unsupported' });
    if (!fs.existsSync(PS)) return resolve({ ok: false, error: 'no-powershell' });

    const dir = path.join(os.tmpdir(), 'locallink-fw');
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch (_) {}

    const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const file = path.join(dir, 'check-' + stamp + '.ps1');
    const outFile = path.join(dir, 'out-' + stamp + '.json');
    const script = template.split('__OUTFILE__').join(psQuote(outFile));

    // 排障用：设置 LOCALLINK_FW_DEBUG=<目录> 可以把实际执行的脚本原样留存下来
    const dbgDir = process.env.LOCALLINK_FW_DEBUG;
    if (dbgDir) {
      try {
        fs.mkdirSync(dbgDir, { recursive: true });
        fs.writeFileSync(path.join(dbgDir, path.basename(file)), script, 'utf8');
      } catch (_) {}
    }

    try {
      // 关键：Windows PowerShell 5.1 读取无 BOM 的 .ps1 时按系统 ANSI 代码页（中文系统是 GBK）解析，
      // 脚本里的中文注释会变成乱码，而且乱码里的字节可能把后续代码行「吃掉」（例如把 `} else {` 吞进注释），
      // 导致逻辑静默出错。所以这里必须写入 UTF-8 **带 BOM** 的文件。
      fs.writeFileSync(file, '\uFEFF' + script, 'utf8');
    } catch (err) {
      return resolve({ ok: false, error: 'write-failed: ' + err.message });
    }

    execFile(
      PS,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file],
      { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const cleanup = () => {
          try { fs.unlinkSync(file); } catch (_) {}
        };
        let data = null;
        try {
          if (fs.existsSync(outFile)) {
            data = JSON.parse(fs.readFileSync(outFile, 'utf8'));
            fs.unlinkSync(outFile);
          }
        } catch (_) {}
        cleanup();
        if (!data) {
          return resolve({
            ok: false,
            error: (err && err.message) || 'no-output',
            stderr: String(stderr || '').slice(0, 500),
          });
        }
        resolve({ ok: true, data });
      }
    );
  });
}

/**
 * 检查当前可执行文件在「当前网络配置」下是否会被防火墙拦截。
 * @returns {Promise<{status:'allowed'|'blocked'|'unknown'|'unsupported', ...}>}
 */
async function checkFirewall(exePath) {
  if (!IS_WIN) return { status: 'unsupported' };

  const exe = exePath || process.execPath;

  const script = `
$ErrorActionPreference = 'Stop'
$exe = ${psQuote(exe)}
$res = [ordered]@{ ok = $false; status = 'unknown'; currentProfile = 0; profiles = @(); defaultInbound = -1; rules = @(); error = '' }
try {
  $fw = New-Object -ComObject HNetCfg.FwPolicy2
  $res.currentProfile = [int]$fw.CurrentProfileTypes
  # DefaultInboundAction 返回的是 NET_FW_ACTION_ 枚举，直接 [int] 转换在部分系统上会抛错，
  # 所以先尝试数值转换，失败再按枚举字符串判断（0=Block，1=Allow）。
  # 注意：Windows PowerShell 5.1 不支持三元运算符 ?:，这里只能用 if/else。
  $res.defaultInbound = 1
  try {
    $dia = $fw.DefaultInboundAction
    try {
      $res.defaultInbound = [int]$dia
    } catch {
      if ([string]$dia -match 'Allow') { $res.defaultInbound = 1 } else { $res.defaultInbound = 0 }
    }
  } catch { $res.defaultInbound = 1 }
  $names = @()
  if ($res.currentProfile -band 1) { $names += 'Domain' }
  if ($res.currentProfile -band 2) { $names += 'Private' }
  if ($res.currentProfile -band 4) { $names += 'Public' }
  $res.profiles = $names

  $blocked = $false
  $allowed = $false
  foreach ($r in @($fw.Rules)) {
    if (-not $r.ApplicationName) { continue }
    if ($r.ApplicationName -ine $exe) { continue }
    if ([int]$r.Direction -ne 1) { continue }              # 1 = 入站
    if (-not $r.Enabled) { continue }
    if (([int]$r.Profiles -band $res.currentProfile) -eq 0) { continue }
    $proto = [int]$r.Protocol
    if ($proto -ne 6 -and $proto -ne 17 -and $proto -ne 256) { continue }   # TCP / UDP / 任意
    $act = [int]$r.Action
    if ($act -eq 0) { $blocked = $true }
    if ($act -eq 1) { $allowed = $true }
    $res.rules += [ordered]@{ name = [string]$r.Name; action = $(if ($act -eq 0) { 'block' } else { 'allow' }); protocol = $proto }
  }

  if ($blocked) {
    $res.status = 'blocked'
  } elseif ($allowed) {
    $res.status = 'allowed'
  } elseif ($res.defaultInbound -eq 0) {
    $res.status = 'blocked'                                # 没有放行规则且默认拒绝入站
  } else {
    $res.status = 'allowed'
  }
  $res.ok = $true
} catch {
  $res.error = $_.Exception.Message
}
$json = $res | ConvertTo-Json -Depth 5 -Compress
[System.IO.File]::WriteAllText(__OUTFILE__, $json, (New-Object System.Text.UTF8Encoding($false)))
`;
  const r = await runPowerShell(script);
  if (!r.ok) return { status: 'unknown', error: r.error, stderr: r.stderr };
  return r.data;
}

/**
 * 通过 UAC 提权，为当前可执行文件添加「允许入站」规则，并删除同路径的 Block 规则。
 * 会弹出系统管理员确认框，用户点「是」才生效。
 * @returns {Promise<{ok:boolean, cancelled?:boolean, error?:string}>}
 */
async function allowFirewall(exePath) {
  if (!IS_WIN) return { ok: false, error: 'unsupported' };

  const exe = exePath || process.execPath;
  const dir = path.join(os.tmpdir(), 'locallink-fw');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (_) {}

  const stamp = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const scriptFile = path.join(dir, 'allow-' + stamp + '.ps1');
  const doneFile = path.join(dir, 'done-' + stamp + '.txt');

  // 提权后执行：先删 Block，再加 Allow；两条都做，避免旧规则继续生效
  const inner = `
$ErrorActionPreference = 'SilentlyContinue'
$exe = ${psQuote(exe)}
$log = @()
try {
  $fw = New-Object -ComObject HNetCfg.FwPolicy2
  foreach ($r in @($fw.Rules)) {
    if (-not $r.ApplicationName) { continue }
    if ($r.ApplicationName -ine $exe) { continue }
    if ([int]$r.Direction -ne 1) { continue }
    if ([int]$r.Action -ne 0) { continue }
    try { $fw.Rules.Remove($r.Name); $log += ('removed-block:' + $r.Name) } catch {}
  }
} catch { $log += ('com-error:' + $_.Exception.Message) }

$out = & netsh advfirewall firewall add rule name="Local Link" dir=in action=allow program="$exe" enable=yes profile=any 2>&1
$log += ($out | Out-String).Trim()
[System.IO.File]::WriteAllText(${psQuote(doneFile)}, ($log -join "\`n"), (New-Object System.Text.UTF8Encoding($false)))
`;
  try {
    // 同样必须带 BOM，否则 5.1 按 ANSI 解析中文注释会出错
    fs.writeFileSync(scriptFile, '\uFEFF' + inner, 'utf8');
  } catch (err) {
    return { ok: false, error: 'write-failed: ' + err.message };
  }

  // 用 Start-Process -Verb RunAs 触发 UAC
  const outer = `
Start-Process -FilePath ${psQuote(PS)} -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',${psQuote(scriptFile)})
`;
  const outerFile = path.join(dir, 'run-' + stamp + '.ps1');
  try {
    fs.writeFileSync(outerFile, '\uFEFF' + outer, 'utf8');
  } catch (err) {
    return { ok: false, error: 'write-failed: ' + err.message };
  }

  const code = await new Promise((resolve) => {
    execFile(
      PS,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', outerFile],
      { windowsHide: true, timeout: 90000 },
      (err) => resolve(err ? (err.code || 1) : 0)
    );
  });

  const cleanup = () => {
    for (const f of [scriptFile, outerFile]) {
      try { fs.unlinkSync(f); } catch (_) {}
    }
  };

  if (code !== 0) {
    cleanup();
    // 1312 / 1223 / 1 通常是用户点了 UAC 的「否」
    return { ok: false, cancelled: code === 1, error: 'uac-cancelled-or-failed (' + code + ')' };
  }

  const log = fs.existsSync(doneFile) ? fs.readFileSync(doneFile, 'utf8') : '';
  try { fs.unlinkSync(doneFile); } catch (_) {}
  cleanup();

  const verify = await checkFirewall(exe);
  return { ok: verify.status === 'allowed', status: verify.status, log };
}

module.exports = { checkFirewall, allowFirewall, IS_WIN };
