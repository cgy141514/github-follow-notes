# 安全政策

## 报告漏洞

如果发现安全问题，请不要公开提交 Issue，也不要在 Issue 中粘贴 Token、Cookie 或用户备注数据。

请通过仓库的 **Security → Report a vulnerability**（GitHub Security Advisories）私下报告，并尽量包含：

- 受影响的版本；
- 复现步骤或最小示例；
- 可能的影响范围；
- 你建议的修复方式（可选）。

会在确认问题后尽快回复并协调修复与披露时间。

## 数据与凭据说明

- 脚本只向 `https://api.github.com` 发起请求。
- GitHub Token 保存在用户脚本管理器的本地存储中，不会上传到第三方。
- 导出的 CSV / JSON / HTML 与备份文件不包含 Token。
- 本项目不收集遥测、统计或远程配置。

仍然建议使用权限最小化的 Token（仅 `read:user`），并定期在 GitHub 设置中检查与撤销不再使用的 Token。
