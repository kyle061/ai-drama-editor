# MotionGit参考接入验收

本轮基于用户的新视频和固定公开仓库版本，来源与许可见[REFERENCE_VIDEO_REVIEW.md](REFERENCE_VIDEO_REVIEW.md)第6节。继续原Project/EDL、Go原子命令、Python Gateway、Go持久任务及原OperationPreview，不替换专业编辑器。

## 已实现的代码

- 对话勾选自动字幕后，原Workflow的project→逐素材ASR→plan；真实时间戳成为模型选段依据，字幕与裁切一次预览确认。没有proposal时允许仅添加字幕，问答未选字幕时仍只读。
- 复用Python原300秒分段ASR/按源摘要和服务模型隔离缓存、逐段Go音频授权/预算及Go TranscriptCommands。规划失败、重启和重开预览不重复成功识别；在途/失败人工retry，不能resume重发。失败ASR节点可手动换服务，完成节点保存各自原绑定。
- Go PrepareBatch独立转换基础MEP ops，严格版本基线、秒数、100项/2MB、已登记asset://、锁定/必留、最终EDL。cut稳定右ID，move/trim/add不波纹，remove可显式波纹，音量上限2。整批暂存、取消、确认、一次撤销/重做和确认幂等。
- 同一编辑器提供上下文复制/可手动复制回退和批量JSON预览；外部指令是数据。操作记录每组三项来自真实AtomicOperationRecord，包含范围/参数/时间定位，区分待确认与已保存；没有定时假进度。
- 新增只读GET `/api/projects/:id/batch-context`、原预览动作POST `batch-edit`；原editor-conversation增加可选transcription快照，原能力GET增加transcription布尔。Go私有`/editor/batch/context|prepare`不直接写项目。

## 实际验证

本机：App 19文件119项；Python127项；Go8个业务测试包、editor/workflow/httpapi race；生产构建；发布门禁3项通过。之后新增的多ASR换服务/必留与null时间负例定向回归通过；最终CI再次完整执行。

明确模拟供应商验收：真实媒体→FFmpeg抽样/音频→Python Gateway→真实ASR句段格式→Go选段与字幕映射→取消/重开/确认/幂等/撤销重做→真实烧录MP4。正常路径ASR1次、规划1次；音频撤权/预算阻止时请求0。规划失败后的ASR成功回执可重启复用；另测第二ASR失败换服务，第一份不重发。模型语义/识别质量不由模拟供应商证明。

浏览器实际点击：勾自动字幕并发送→保存回复/原始ASR→取消后1片段0字幕不变→刷新重开原结果→确认后2片段2字幕→人工改第一句，直接落盘且无新增弹窗→复制上下文/受限ops音量预览→确认后属性面板实测60%。源测试媒体为明确彩条/音调夹具。截图在本机`outputs/ai-auto-studio-motiongit-2026-11-20`，不作为真实语义质量证据。

安装包脚本新增editorSubtitlesFixture与batchEditingFixture，并进入发布门禁；实际GitHub/服务器结果见下方发布记录，不用本机测试代替双平台安装。

## 兼容与容量

兼容版d0ae647先关闭新字幕DAG默认创建，隔离安装验收启用AUTO_STUDIO_EDITOR_TRANSCRIPTION=1；同SHA服务器/双平台安装后验证与Release摘要已通过，后续提交默认启用。旧M1.1工作流读取器不认识此会话，不能提前在其工作区创建。工程格式/EDL字段无变化，普通剪辑无Token仍可用。

当前ASR工具每回执60KB、依赖输入1MB、单节点120秒，最多16素材/每素材1GB/ASR最多60×300秒；超过上限明确失败，不能按这些上限宣称长视频质量/性能已验收。原声不等于替换/混音音轨，相关高级对齐仍待补充。

本次部署前磁盘仅814718976字节；在独占部署锁下仅删除6个最旧已完成历史发布的可重建node_modules。当前ced411e与上一可回滚d5f032d程序/依赖保持，全部工程/素材/凭据保持，释放后3363373056字节。不是自动保留策略，也未删除历史源码。

## 未完成

完整MEP1文件目录、单密钥/心跳、look/roughcut/template/整单依赖撤回尚未实现；本桥接不能称为符合MEP1。未安装或复制MotionGit运行时/模板。多图层、确定性代码场景、三套视觉模板、真正的三步自动执行/暂停接管、真实ASR供应商及三类长素材/原生设备验收仍在原M1.3/M1.4与M2～M6，不以本次通过抵扣。下项优先完成真实执行反馈及同一工作台业务验收，再推进可编辑图层/模板。

## 发布与成片证据

兼容发布d0ae6476973ed97796901ae3bc3628ea1a27c96c：Verify/deploy 44596986524、Desktop/release 44596986314均SUCCESS。安装后两平台editorSubtitlesFixture均ASR1次+规划1次，batchEditingFixture为4操作/0模型请求，均PASS；报告、清单和GitHub资产摘要一致。服务器12个原工程完整SHA、Key绑定标志及预算保持，默认字幕开关false符合兼容阶段。

本机实际浏览器工程的校对/批量音量结果已导出：2.034秒、1920×1080 H.264、971563字节，完整解码通过；人工校对SRT保留，尾段/首段PCM RMS比0.5996098，对应60%音量。MP4 SHA-256为55ddfee8d575c98e10b632f4661af0670e73e2952b5a9abf21cacec9c9e5dab9。证据local-subtitle-edit.mp4/.srt及local-export-verification.json。彩条/音调及模拟供应商不作为真实识别质量证据。

当时用户服务器模型目录只返回11个ID，没有可确认的ASR或gpt-image模型；gpt-6.1-sol仅验证过文字/抽样画面输入，当时未发送ASR请求。之后操作者明确“统一的key先用着”，已按原绑定执行一次真实转写，结果与后续处理见下节；不再要求另绑Key。

默认启用发布4c50499059051c024bc0ef70e0026ca31172ea9a：Verify/deploy 44599631592、Desktop/release 44599631653均SUCCESS。最终Release为[desktop-v0.3.0-4c5049905905](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-4c5049905905)。两平台安装后新字幕/批量夹具再次PASS，安装包元数据、报告、manifest和SHA256SUMS均经GitHub资产摘要校验。macOS为完整ad-hoc封装，非Developer ID/公证；Windows未签名，不计作真实设备窗口或正式签名验收。README稳定下载入口指向本Release。

最终服务器实际公开样片验收：新建明确标注的MDN CC0测试工程prj_5605c569-0a12-4994-b451-729a6eaad850。真实上传→Go探测/登记→4项MEP ops→真实JPEG前后预览→取消不改工程→重新预览/确认→重复确认幂等→撤销/重做→MP4。两段源范围可回溯，成片3.022秒、1920×1080、H.264/AAC、1163819字节，完整解码通过，SHA-256为343165b7ca4f3159914beb74062ac01f6706fd8069f5df1ef5cd330056e687f0。未调用生成模型，不算语义选段或ASR质量验证。

启用开关实测true；原12工程完整摘要、绑定标志和预算保持。仅新增上述1个验收工程，服务器现13工程。证据位于本机outputs/ai-auto-studio-motiongit-2026-11-20/server-live/live-result.json、对应MP4和server-enabled.json；本轮隔离浏览器验收服务在结束时关闭。完整MEP宿主/模板/多图层/三步自动执行与长素材质量仍按未完成列表推进。

## 统一Key的实际转写验证

按操作者指示继续复用App内已绑定的统一Key：planning与transcribe均为openai/gpt-6.1-sol，不新增供应商/密钥、不扩大发送授权、不改预算或猜测模型。使用本机Samantha合成已知英文句子的3.6秒MP4作为明确测试源，非用户录音/模型转写结果，SHA-256为7f988ce1187fc925cd8902be12ddc4adafc58abbee54716585a3bde01ffb5344。

业务版4c50499的真实App→Go工作流→Python Gateway→现有服务转写请求仅一次，返回HTTP404正文`404 page not found`。任务task_85fae57b3e2e313bb82b0a6c7cb03468的project节点成功、asr_0暂停且attempts=1、plan仍pending且attempts=0；无自动重试/换模型。仅新增明确测试工程prj_8e5ca231-7756-46a9-b71b-f7417517f9e0，原13工程及配置/Key绑定标志/预算不变。证据位于本机outputs/ai-auto-studio-unified-key-2026-11-20/source.json及unified-asr-result.json，均不含密钥。未核实供应商实际计费，不将未知费用写成零；这个结果只证明当前服务/配置的转写路由不可用，不证明Key无效或所有模型都不支持语音。

后续代码把这一精确响应识别为speech_endpoint_unavailable，提示核对转写接口后手动重试、无需重复绑定Key。JSON404模型错误及其他供应商错误保持原分类/脱敏。真实WAV/FFmpeg+明确模拟供应商的15项转写测试通过，包含同Key的ASR失败后文字成功、配置/媒体不变、无自动重试及JSON404/401不误判；不是实际识别质量验收。没有重新发送这次真实失败任务；M1.4仍未完成。

本次全量验证：19文件119项App测试、131项Python测试、Go8包、构建及15项服务器部署测试通过。首次沙箱运行因禁止监听127.0.0.1（EPERM）失败，不计作通过；允许本机测试服务后完整重跑通过。仅新增Gateway错误分类与说明，不改变EDL/任务/凭据格式或授权规则，故未修改AGENTS.md。

发布29850a10a1ae55f4db821c1019157d62d91ead56：[Verify/deploy 44664227344](https://github.com/kyle061/ai-drama-editor/actions/runs/44664227344)与[Desktop/release 44664227305](https://github.com/kyle061/ai-drama-editor/actions/runs/44664227305)均SUCCESS，另3项本地发布门禁测试通过。[双平台Release](https://github.com/kyle061/ai-drama-editor/releases/tag/desktop-v0.3.0-29850a10a1ae)的报告、manifest、SHA256SUMS和GitHub安装包资产大小/摘要一致；包内字幕/批量/无Key编辑与真实MP4验收均PASS（模型回执为明确模拟供应商），不计作物理设备窗口或真实语音质量验收。

服务器运行SHA实测相同，发布前后全部14个工程文件摘要、完整公开设置摘要（含授权/模型分配）、Key绑定标志和预算一致；原实测暂停任务完整记录及attempts保持不变，没有重新请求ASR或规划。证据为本机同目录server-before.json、server-after.json、deployment-comparison.json和desktop-v0.3.0-29850a10a1ae报告目录。README稳定下载入口已指向这一已验证Release；当前功能缺口仍按M1.3/M1.4与M2～M6推进。

后续M1.3已补真实Go逐项暂存执行、原工作台未来三步、暂停/取消/接管及最终一次保存，见[逐项执行验收](OPERATION_EXECUTION_ACCEPTANCE.md)。上文“未完成三步执行”为当时发布范围；不影响其余模板/多图层和真实ASR缺口。


后续M2.1已在同一工作台补四层画面、画中画/分屏、矩形/层序、Go合成与混音、MEP set.box和add/move.track，并补布局逐项执行。兼容发布先于默认启用；实际范围、包内像素门禁、浏览器/CC0成片及最终发布见[VIDEO_LAYERS.md](VIDEO_LAYERS.md)。上文多图层未完成是当时范围，动态模板和AI自动素材编排仍未交付。
