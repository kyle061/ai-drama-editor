# 多画面合成：MotionGit布局协议的受限落地

目标是原视频叠加自有图片或B-roll并保留可编辑工程。参考公开MEP的画布box与轨道排列语义，自有实现复用原Project、EDL、Go ApplyCommands、OperationPreview、Renderer与FFmpeg；不复制MotionGit运行时、品牌、模板或媒体。

## 合同

- Project formatVersion1不变；Clip可选videoLayer 0～3，缺省0；可选box{x,y,w,h}以工程1080画布像素计，缺省满屏。层号大者在上，EDL规范轨道见EDL.md。音频片段不能带画面布局。
- 新setVideoLayout可单独改层或矩形；box:null恢复满屏，缺省保留。Go验证锁定、范围、同层重叠，所有命令仍先暂存再原confirm一次保存/撤销。日常手动操作以手势授权；AI/批次仍整体审核。
- split继承布局；trim/move/delete/add的波纹只移动同通道同层，不能静默改变其他层。修改主画幅后矩形越界会明确拒绝，须先调布局。
- 原播放器使用同一层序、矩形、裁切与淡入；非时钟视频静音显示，全部原声与替换音频进入现有Web Audio监听。监听音量不改EDL。
- Go静帧与MP4共用图层合成器。仅实际片段边界分段，输入句柄不随整条片段数增长；每段实际合成图片/视频与原声/替换/独立声音，最终FFmpeg封装；原单轨满屏仍走旧渲染路径。PNG alpha保留；输出YUV420坐标/尺寸可能存在至多2像素取整。
- OperationPreview前后静帧支持层，取消不落工程。任务仍由原Renderer管理取消/等待和清理，不增加队列或可写Store。
- 旧AI范围规划器尚无跨层联动语义，遇有布局的工程明确拒绝结构选段/重排，不能flatten或丢掉补充画面。只读分析及字幕/手动编辑继续可用。

## 兼容发布

先发布可读取/预览/恢复/导出布局的版本，默认不创建；隔离验收设置AUTO_STUDIO_VIDEO_LAYERS=1。包内新增videoLayersFixture验证真实图片叠加、取消/确认/撤销重做/重读、规范EDL、MP4完整解码与叠加位置RGB测量；模型请求0。两平台和服务器通过后再默认开启UI/MEP创建。本文件不提前记作整个M2交付。

## 尚未交付

任意多音频轨、旋转/透视/关键帧、图文代码场景、MotionGit模板/.motion运行时、AI自动匹配补充素材与完整MEP1文件宿主仍在清单中。四层合成不抵扣这些能力，也不抵扣真实语音识别或三类长素材验收。
