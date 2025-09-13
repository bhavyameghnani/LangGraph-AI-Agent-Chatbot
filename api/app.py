# app.py
from flask import Flask, jsonify, request, Response, stream_with_context
from flask_cors import CORS
import json
from langgraph_backend import (
    list_threads,
    generate_thread_id,
    load_conversation,
    stream_response,
    index_pdfs,
)
from langchain_core.messages import HumanMessage

app = Flask(__name__)
CORS(app)

@app.route("/api/threads", methods=["GET"])
def api_list_threads():
    return jsonify({"threads": list_threads()})


@app.route("/api/create_thread", methods=["POST"])
def api_create_thread():
    return jsonify({"thread_id": generate_thread_id()})


@app.route("/api/load/<thread_id>", methods=["GET"])
def api_load(thread_id):
    messages = load_conversation(thread_id)
    serialized = []
    for m in messages:
        role = "user" if isinstance(m, HumanMessage) else "assistant"
        content = getattr(m, "content", None) or getattr(m, "text", "")
        serialized.append({"role": role, "content": content})
    return jsonify({"messages": serialized})


@app.route("/api/stream", methods=["POST"])
def api_stream():
    data = request.get_json()
    if not data or "message" not in data:
        return jsonify({"error": "missing 'message'"}), 400

    user_message = data["message"]
    thread_id = data.get("thread_id")

    @stream_with_context
    def generator():
        for chunk in stream_response(user_message, thread_id):
            yield json.dumps({"chunk": chunk}) + "\n"
        yield json.dumps({"done": True}) + "\n"

    return Response(generator(), mimetype="text/event-stream")


@app.route("/api/reindex", methods=["POST"])
def api_reindex():
    """Force re-index PDFs"""
    index_pdfs(force_reindex=True)
    return jsonify({"status": "re-indexed"})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5005, debug=True)
