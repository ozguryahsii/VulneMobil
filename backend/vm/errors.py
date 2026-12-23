class ApiError(Exception):
    STATUS = {
        "invalid_session": 401,
        "invalid_identity": 401,
        "nonce_missing": 401,
        "forbidden": 403,
        "not_found": 404,
        "method_not_allowed": 405,
        "conflict": 409,
        "idempotency_conflict": 409,
        "still_affected": 409,
        "not_affected": 409,
        "validation": 422,
        "rate_limited": 429,
        "provider_unavailable": 503,
        "provider_not_configured": 503,
    }

    def __init__(self, code: str, fields: list[str] | None = None, retry_after: int | None = None):
        super().__init__(code)
        self.code, self.fields, self.retry_after = code, fields, retry_after
        self.status = self.STATUS[code]
