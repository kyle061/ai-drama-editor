"""Saved editor planning: reuse Go context and the single ModelGateway."""
from pydantic import BaseModel, ConfigDict, Field, ValidationError


class EditContext(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    system: str = Field(min_length=1, max_length=100000)
    context: str = Field(min_length=1, max_length=1000000)
    expectedModel: str = Field(min_length=1, max_length=200)


async def execute(gateway, request):
    from .gateway import GatewayError
    from .production import usage_record
    try:
        value = EditContext.model_validate(request.toolInput)
    except ValidationError as error:
        raise GatewayError("tool_input", "剪辑上下文格式无效", 422) from error
    if request.provider.model != value.expectedModel:
        raise GatewayError("model_changed", "模型配置已变化，请核对后手动重试", 409)
    await gateway.authorize_live(request, "text")
    result = await gateway.execute(request.model_copy(update={
        "action": "text", "toolId": "editor-assist",
        "system": value.system, "input": value.context,
    }))
    reply = result["text"]
    if not reply.strip() or len(reply) > 60000:
        failure = GatewayError("tool_output", "剪辑方案为空或超过60000字符", 422)
        failure.receipt = {"providerId": request.provider.id, "model": request.provider.model,
                           "usage": usage_record(result.get("usage")), "costUSD": None,
                           "resultValidation": "failed"}
        raise failure
    return {"result": {"reply": reply}, "providerId": request.provider.id,
            "model": request.provider.model, "usage": usage_record(result.get("usage")), "costUSD": None}
