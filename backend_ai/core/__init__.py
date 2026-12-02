__all__ = ["Gateway", "Pipeline", "Scheduler"]

def __getattr__(name: str):
    if name == "Gateway":
        from .gateway import Gateway
        return Gateway
    if name == "Pipeline":
        from .pipeline import Pipeline
        return Pipeline
    if name == "Scheduler":
        from .scheduler import Scheduler
        return Scheduler
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")