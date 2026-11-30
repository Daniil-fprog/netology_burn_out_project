"""Lazy Russian-to-English translation for sentiment inference."""

from functools import lru_cache

from app.core.config import TRANSLATION_MODEL_NAME


@lru_cache(maxsize=1)
def get_translation_pipeline():
    """Лениво загружает и кеширует модель перевода с русского на английский."""

    import torch
    from transformers import AutoModelForSeq2SeqLM, AutoTokenizer

    try:
        tokenizer = AutoTokenizer.from_pretrained(
            TRANSLATION_MODEL_NAME, local_files_only=True
        )
        model = AutoModelForSeq2SeqLM.from_pretrained(
            TRANSLATION_MODEL_NAME, local_files_only=True
        )
    except OSError:
        tokenizer = AutoTokenizer.from_pretrained(TRANSLATION_MODEL_NAME)
        model = AutoModelForSeq2SeqLM.from_pretrained(TRANSLATION_MODEL_NAME)
    model.to(torch.device("cpu"))
    model.eval()
    return tokenizer, model, torch


def translate_to_english(text: str) -> str:
    """Переводит непустой русский текст на английский для sentiment-модели."""

    if not text or not text.strip():
        return ""

    tokenizer, model, torch = get_translation_pipeline()
    inputs = tokenizer(
        text,
        return_tensors="pt",
        padding=True,
        truncation=True,
        max_length=512,
    )
    with torch.no_grad():
        output_tokens = model.generate(
            **inputs,
            max_length=512,
            num_beams=4,
            early_stopping=True,
        )
    return tokenizer.decode(output_tokens[0], skip_special_tokens=True)
