# Agent Note: 两代 PowerShell 用同一下载目录核对并解压 Windows 包

Status: implemented

## Problem

[便携版](2026-12-30-portable-reader.md)与轻量套件共享下载说明。在带方括号的目录中，新版 PowerShell 的解压模块会误判目录冲突。Windows PowerShell 5.1 还会在读取相对路径时把转义符当成文件名的一部分。

## Decision

[手册](../../../../docs/cookbook/windows-preview.md)从唯一 ZIP 的目录组合绝对路径，按文件名和摘要核对清单。使用 .NET 按字面路径读取和解压，已有目标目录时保留原件并停止。Windows 作业对两代 PowerShell 运行[手册回归](../../../../scripts/windows/check-extraction.ps1)。固定代码块摘要后才执行。每个错误用例还要核对被拒原因，以免路径解析失败被误判为校验通过。

## Alternatives considered

1. 要求用户把 ZIP 移到不含方括号的路径。
   - 最强理由：命令可以保持很短。
   - 为何被否：普通合法目录也会不必要地失败。
2. 只在新版 PowerShell 中测试。
   - 最强理由：便于在多平台复验。
   - 为何被否：用户系统内置版本不具备同样的相对路径行为。

## Consequences

- 收益：校验、解压和检测目标目录使用同一位置，既有安装文件和备份不会被解压覆盖。
- 代价：手册内的命令需要 .NET 压缩库，改动代码块或错误信息后要同步审阅测试。
