"""Train the binary English sentiment model used after RU→EN translation."""

import re
from pathlib import Path

import joblib
import pandas as pd
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import classification_report
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline


ROOT = Path(__file__).resolve().parent
DATA_PATH = ROOT / "data" / "Sentiment140.csv"
MODEL_PATH = ROOT / "models" / "sentiment_model.joblib"


def clean_text(text: str) -> str:
    text = str(text).lower()
    text = re.sub(r"http\S+|@\w+", "", text)
    text = re.sub(r"[^a-z\s]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def main() -> None:
    columns = ["target", "id", "date", "flag", "user", "text"]
    frame = pd.read_csv(DATA_PATH, encoding="latin-1", names=columns)
    frame["target"] = frame["target"].replace({4: 1})
    frame["text"] = frame["text"].map(clean_text)

    x_train, x_test, y_train, y_test = train_test_split(
        frame["text"],
        frame["target"],
        stratify=frame["target"],
        test_size=0.3,
        random_state=1,
    )
    model = Pipeline(
        [
            (
                "tfidf",
                TfidfVectorizer(
                    sublinear_tf=True,
                    ngram_range=(1, 2),
                    min_df=3,
                    max_features=200_000,
                ),
            ),
            ("logreg", LogisticRegression(max_iter=1000, solver="saga", C=1.0)),
        ]
    )
    model.fit(x_train, y_train)
    print(classification_report(y_test, model.predict(x_test)))
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, MODEL_PATH)
    print(f"Model saved to {MODEL_PATH}")


if __name__ == "__main__":
    main()
