# 数据持久化现状与目标

当前工程仍由 Store 原子写 project.json，包含内容、revision、撤销快照和操作记录；素材为同目录真实文件。

目标 PostgreSQL 存储服务器业务，SQLite 存储本地索引，Redis 管理服务端队列。本轮提供 infra/migrations/0001_project_index.sql（PostgreSQL）和 infra/local-index.sql（SQLite）的版本化初始索引定义；没有把这些表伪装成已接入业务。

Compose 中 PostgreSQL 只在新空数据卷执行 initdb SQL；未来升级必须提供显式迁移命令，不能假设重启自动升级。当前机器没有 Docker，本轮不声称数据库或 Redis 运行通过。

索引不得变成独立编辑状态，后续迁移必须保留 EDL/Project 的单一权威和离线工作能力。组织、用户、计费及协作表留待对应业务实现，避免先创建无法使用的空模块。
