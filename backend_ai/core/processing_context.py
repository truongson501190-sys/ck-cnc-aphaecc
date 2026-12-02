from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class ProcessingContext:
    document_id: str
    filename: str
    image: Any = None
    raw_text: str = ""
    fields: dict[str, Any] = field(default_factory=dict)
    confidence: float = 0.0
    reasoning: str = ""
    needs_review: bool = True
    source: str = "ocr"
    processing_time: float = 0.0
    ocr_engine_used: str = ""
    llm_used: bool = False
    error: Optional[str] = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "document_id": self.document_id,
            "filename": self.filename,
            "image": self.image,
            "raw_text": self.raw_text,
            "fields": self.fields,
            "confidence": self.confidence,
            "reasoning": self.reasoning,
            "needs_review": self.needs_review,
            "source": self.source,
            "processing_time": self.processing_time,
            "ocr_engine_used": self.ocr_engine_used,
            "llm_used": self.llm_used,
            "error": self.error,
        }
