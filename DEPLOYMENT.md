# 本机部署

网页和 API 由本机服务提供，地址为 http://127.0.0.1:10001/。
PostgreSQL 容器 `regulatory-platform-pg` 使用本地持久卷，
数据库端口仅绑定本机的 `127.0.0.1:55432`。连接信息保存在
Git 已忽略的 `.env.postgres.local`。

## 启动

在项目根目录运行：

```powershell
docker start regulatory-platform-pg
python -m pip install -r server/requirements.txt
npm run build
python -m dotenv -f .env run -- python -m dotenv -f .env.postgres.local run -- python -m uvicorn server.app.main:app --host 127.0.0.1 --port 10001
```

在另一个终端启动后台任务：

```powershell
$env:AI_JOB_WORKER_ENABLED = 'true'
python -m dotenv -f .env.postgres.local run -- python -m server.app.ai_worker
```

通过 http://127.0.0.1:10001/api/v1/health 检查 API。
数据库容器需在 API 和后台任务之前启动。上传文件仍保存在本地上传目录。

## 恢复数据

现有数据库已导入业务数据和向量。恢复到新数据库时，可用
`python import_postgres_snapshot.py --runtime --source <backup.db> --output <temporary.sql>`
生成业务导入文件，再用 `psql -v ON_ERROR_STOP=1 -f <temporary.sql>` 导入。
目标库需安装 pgvector 且尚无 `platform` schema。运行不带 `--runtime` 的
导入命令可以恢复向量和业务快照。临时 SQL 含业务数据，应保存在 Git 之外。
