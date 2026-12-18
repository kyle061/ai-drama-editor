# EDL 2.0.0 core profile

唯一 Schema：`packages/edl/schema/edl.schema.json`。`npm run protocol:generate` 生成 TypeScript、Go、Python 类型及 Go 内嵌 Schema；不要手改生成文件。`cases.json` 由三种语言共同验证。

## 时间与身份

- `schemaVersion: 2.0.0`；所有编辑时间必须是非负安全整数 ticks，时长为正整数。
- `ticksPerSecond: 35280000`。30k/1001 帧率每帧 1177176 ticks；48kHz 样本 735 ticks；44.1kHz 样本 800 ticks。帧位置从绝对帧数换算，避免逐帧累计舍入。
- `frameRate` 使用 numerator/denominator，均为正整数。安全整数上限 9007199254740991；范围求和也必须安全。
- timelineStart / timelineDuration 描述时间线；sourceStart / sourceDuration 描述素材。core profile 目前 speed=1，两种时长必须相同。
- `asset://<id>` 是稳定身份，不能以本机绝对路径充当 ID。文件路径只在本地素材登记中解析；导出 EDL 不带路径或凭据。

## 校验与兼容

结构校验拒绝未知字段、版本、非法范围、非整数时间和未实现速度。语义校验拒绝重复实体 ID、缺失引用、同轨重叠、越界源范围、无效字幕绑定、无效音轨绑定和越界淡入。

字幕可绑定片段偏移，或使用 absoluteStart；不能混用。缺失素材 status 可保存以便修复，但实际渲染要求真实文件可用。

TypeScript `validateEdl / serializeEdl / deserializeEdl`、Go `Validate / Serialize / Deserialize`、Python 同名能力使用同一 Schema 和共同夹具。旧 `ai-auto-studio/edl@1` 通过 `src/core/protocol.ts:migrateEdl` 显式升级；未知版本拒绝。旧导出未保存名称/hasAudio 全部信息，迁移使用工程 ID 作缺省名称，并依据旧轨道音频状态推断；实际恢复仍以当前登记为准。

## 桌面恢复与渲染

新版下载：GET `/api/v1/projects/:id/edl`。旧 `/api/projects/:id/edl` 保持 @1；可带 `?version=2`。

界面“恢复 EDL”只恢复同工程及已登记素材，首先进入操作预览；确认后增加当前 revision，不把旧 EDL 的 revision 覆盖到当前工程。恢复可撤销。

`renderEdl` 从校验后的 EDL 和独立素材登记构造渲染状态，再复用现有 FFmpeg 渲染器。协议不应擅自解析外部 URI 或下载媒体。

当前桌面执行器只接受已有横/竖/方形输出和一个视频、一个音频通道；额外轨道或轨道级状态明确拒绝。高级速度、变换、特效、关键帧、调色及独立 EDL 工程包迁移留待后续 schema/capability 演进；不能标记为已支持。

`render.subtitleMode` 为可选的 `sidecar | burn-in`。缺省沿用原独立 SRT 行为，导出弹窗只对本次不可变快照设置该字段；工程 EDL 下载不保存上次导出选择。burn-in 使用当前字幕和 CueStyle：字体、12～200 输出像素字号、#RRGGBB/#RRGGBBAA 颜色、top/center/bottom、1～6 行；最终渲染器对这个可执行子集检查，不支持的样式和过长文本明确拒绝。SRT 始终另存，旧 EDL 与 sidecar 不受影响。共同夹具覆盖合法 burn-in 与非法枚举，生成类型随唯一 Schema 更新。

## 声音淡入淡出

Clip可选`audioFadeInTicks`/`audioFadeOutTicks`为非负整数，缺省0，合计不得超过`timelineDuration`；三语言语义校验与共享夹具一致。Project保持formatVersion 1，以可选`audioFadeInMs`/`audioFadeOutMs`映射，不另存时间线。旧无字段工程、历史和EDL继续读取。

`setAudioFades {clipId,fadeInMs,fadeOutMs}`同时更新两端；复用Go执行器、原OperationPreview/confirm、原子批次和撤销重做。0关闭渐变，时长与NaN/锁定错误整批拒绝。曲线为线性振幅，保持中间音量，静音仍为静音。FFmpeg在重置输入PTS后、时间线delay前应用afade；原声、视频替换音频与背景音轨共用过滤器。

裁切后渐变依附新的两端，若长度不足则拒绝，先调整渐变再裁切。分割只保留原始左端淡入/右端淡出，内侧不重复渐变；暂不支持在渐变区域内分割，明确提示先缩短渐变，不静默改变声音。复制/移动保持参数。高级音量关键帧/交叉淡化仍未开放。

可选字段先发布兼容执行/校验后启用属性面板，保证紧邻前一版本可以读取新保存的工程与EDL。播放器试听在UI发布后按AudioContext时钟调度，支持seek/播放速度；不将调度测试当物理音频设备验收。

## 可选画面布局

Clip.box为画布像素的{x,y,w,h}，缺省满屏；尺寸至少2像素，必须完全在project.resolution内，仅视频轨允许。保持cropX/Y在该矩形内cover裁切，支持PNG透明通道与现有画面淡入，不支持旋转。共享三语言夹具覆盖边界/类型/未知旋转字段。

Project适配以videoLayer 0～3派生video轨：track-video（order0）及track-video-N（orderN），更大层位于上面；声音保留单轨。一般EDL语义仍允许独立轨，App恢复仅支持此规范子集；旧单视频轨ID仍可读取。详见[VIDEO_LAYERS.md](VIDEO_LAYERS.md)。
