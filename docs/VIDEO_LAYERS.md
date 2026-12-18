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

兼容版242dfe0ece9e1c58d75e240ab6e7f6417fdd3b37已先发布读取/预览/恢复/导出布局，默认不创建。Verify/deploy 44689236353、Desktop/release 44689236360全部成功，两平台videoLayersFixture实际像素、清单及GitHub资产摘要通过后，操作版才默认启用。AUTO_STUDIO_VIDEO_LAYERS=0可关闭新布局创建并保留读取/渲染。

操作版在素材卡片直接添加画中画，自动选中并打开原属性，支持精确矩形、层级、开始位置和四种预设。新增POST /api/projects/:id/overlay仍返回原OperationPreview；私有Go /api/v1/editor/overlay只返回原子命令，不保存工程。MEP add/move可选track（当前画面轨编号0最上层，或top新建上层），set.box/null；按同一批前序操作后的层序解析，bottom/旋转明确拒绝。参考公开MEP规范固定至8304ffcc722628aae491725dddc9a85c02a9ca95。本次不抵扣完整MEP宿主或整个M2。

## 尚未交付

任意多音频轨、旋转/透视/关键帧、图文代码场景、MotionGit模板/.motion运行时、AI自动匹配补充素材与完整MEP1文件宿主仍在清单中。四层合成不抵扣这些能力，也不抵扣真实语音识别或三类长素材验收。

## 实际验证

本地20文件128项App、136项Python、Go8包、editor/httpapi race、构建、15项部署回归和3项发布门禁通过。Go新增真实多视频/PNG叠加、坐标像素、完整MP4解码、原子回滚与轨道映射；App新增真实上传→原预览→确认→重启→撤销集成测试。生成文件由唯一Schema重生成。

实际浏览器通过素材卡片添加、自动打开属性、分屏/精确位置/换层、播放、撤销重做和刷新重开；日常操作没有确认弹窗。使用公开CC0 MDN flower样片及同源抽帧，无模型请求。明确合成像素夹具MP4完整解码，叠加位置RGB为[251,0,0]，不冒充AI质量。实际CC0成片与最终发布证据在本节补录。

![真实多画面工作台](screenshots/layers-workbench.jpg)


核心修改位置：共享Schema及三语言生成类型；Go editor/video_layout.go、layer_render.go、edit.go、protocol.go与execution.go；原HTTP/OperationService传输；App/Player/Timeline/Inspector；verify-video-layers-package及原发布门禁。新增布局原子指令已经进入逐项执行允许列表，包内验证真实暂停/继续、完整回执和最终一次保存。

本地浏览器CC0工程导出5.089秒、1920×1080 H.264/AAC、1889485字节，完整解码通过，SHA-256为a5c57297607ed2f2ea2ad490bbbb251fdb76e8f8282c26192bccfb702ca7ea85。UI截图对应操作版5166d89；最终25e7587只补逐项执行允许列表和门禁，页面相同。

服务器25e7587已通过真实HTTPS/App/Go/FFmpeg验收：同一公开CC0工程prj_c5e8e3b1-5a26-4c1e-a410-46bbff634985完成视频叠加、真实前后帧、取消/确认幂等/撤销重做、MEP换层/矩形/音量三项逐步执行和MP4。成片5.089秒、1920×1080 H.264/AAC、1945912字节，完整解码，SHA-256为18433f238f0a31215207f2a188ac9c86bc79e08687fb56a75d47d2108f13f253。原15工程、完整设置摘要、Key绑定/授权/预算及原暂停ASR任务与部署前基线逐项一致；仅新增上述验收工程，现16工程。模型请求0，不抵扣AI素材理解、ASR或长素材质量。证据位于本机outputs/ai-auto-studio-layers-2026-11-20。


最终发布25e7587d0a43e6af9c45b5f2227d7f2f1386d454：[Verify/deploy 44692416369](https://github.com/kyle061/ai-drama-editor/actions/runs/44692416369)与[Desktop/release 44692416583](https://github.com/kyle061/ai-drama-editor/actions/runs/44692416583)均SUCCESS。[两平台开发版Release](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-25e7587d0a43)的两份报告、manifest、SHA256SUMS和GitHub安装包资产大小/摘要全部一致。videoLayersFixture均PASS，包含真实叠加像素[251,0,0]、无模型画中画入口、MEP层序/矩形、布局两步执行的暂停/继续、实际未保存/最终保存与MP4完整解码。既有字幕、六步剪辑执行/接管和无Key专业编辑门禁继续通过；其他模型报告为明确模拟供应商，不计作真实识别质量。macOS仍为ad-hoc开发封装，Windows未签名；不冒充物理设备窗口或正式签名验收。

服务器历史部署曾因磁盘不足失败，已在独占部署锁下仅回收旧发布的可重建node_modules。最终25e7587、上一5166d89和兼容242dfe0源码/依赖，以及全部工程、素材、凭据保持；最终可用空间3580604416字节，双服务active。不是自动磁盘保留策略，后续R14仍需补齐。
