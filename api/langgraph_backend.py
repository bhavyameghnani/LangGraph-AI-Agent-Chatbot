# langgraph_backend.py
# Hybrid Agentic AI: KnowledgeBase + DuckDuckGo + SqliteSaver

import os
import sqlite3
import uuid
from dotenv import load_dotenv
from typing import TypedDict, Annotated

from langgraph.graph import StateGraph, START, END
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.graph.message import add_messages
from langchain_core.messages import BaseMessage, HumanMessage, AIMessage
from langchain_community.vectorstores import FAISS
from langchain_community.document_loaders import PyPDFLoader
from langchain_community.tools import DuckDuckGoSearchResults
from langchain.text_splitter import RecursiveCharacterTextSplitter
from langchain_huggingface import HuggingFaceEmbeddings

load_dotenv()

# -------------------------------
# Setup SQLite DB
# -------------------------------
DB_DIR = os.path.join(os.path.dirname(__file__), "database")
os.makedirs(DB_DIR, exist_ok=True)
DB_PATH = os.path.join(DB_DIR, "chatbot.db")

conn = sqlite3.connect(database=DB_PATH, check_same_thread=False)
checkpointer = SqliteSaver(conn=conn)

# -------------------------------
# KnowledgeBase setup
# -------------------------------
KB_DIR = os.path.join(os.path.dirname(__file__), "KnowledgeBase")
PDF_DIR = os.path.join(KB_DIR, "InputPDFs")
VEC_DIR = os.path.join(KB_DIR, "VectorDB")
os.makedirs(PDF_DIR, exist_ok=True)
os.makedirs(VEC_DIR, exist_ok=True)

# ----- Embedding Model (local HuggingFace) -----
EMBED_MODEL = HuggingFaceEmbeddings(model_name="./models/sentence-transformers/all-MiniLM-L6-v2")

VECTOR_INDEX_PATH = os.path.join(VEC_DIR, "faiss_index")
vectorstore = None


def index_pdfs(force_reindex: bool = False):
    """Index PDFs if not already done or force=True"""
    global vectorstore

    if os.path.exists(VECTOR_INDEX_PATH) and not force_reindex:
        vectorstore = FAISS.load_local(VECTOR_INDEX_PATH, EMBED_MODEL, allow_dangerous_deserialization=True)
        print("✅ Loaded existing vector index")
        return

    print("📄 Indexing PDFs...")
    docs = []
    splitter = RecursiveCharacterTextSplitter(chunk_size=1000, chunk_overlap=100)

    for file in os.listdir(PDF_DIR):
        if file.lower().endswith(".pdf"):
            path = os.path.join(PDF_DIR, file)
            loader = PyPDFLoader(path)
            pages = loader.load()
            chunks = splitter.split_documents(pages)
            docs.extend(chunks)

    if not docs:
        print("⚠️ No PDFs found to index.")
        return

    # Create FAISS vector store
    vectorstore = FAISS.from_documents(docs, EMBED_MODEL)
    vectorstore.save_local(VECTOR_INDEX_PATH)
    print("✅ PDF indexing complete")


# Index on startup
index_pdfs()

# -------------------------------
# LangGraph State
# -------------------------------
class ChatState(TypedDict):
    messages: Annotated[list[BaseMessage], add_messages]


def classify_query(query: str) -> str:
    """Simple classifier: KB if query looks document-related, else websearch"""
    q_lower = query.lower()
    if any(word in q_lower for word in ["document", "pdf", "analysis", "report", "contract", "cb insights"]):
        return "knowledgebase"
    return "websearch"


def router_node(state: ChatState):
    """Route query to KB or Web"""
    messages = state.get("messages", [])
    user_query = messages[-1].content if messages else ""
    route = classify_query(user_query)
    return {"route": route, "messages": messages}


def knowledgebase_node(state: ChatState):
    """Answer using KnowledgeBase"""
    messages = state.get("messages", [])
    query = messages[-1].content

    if vectorstore:
        results = vectorstore.similarity_search(query, k=3)
        if results:
            context = "\n".join([doc.page_content for doc in results])
            response = AIMessage(content=f"📄 Based on documents:\n{context}")
            return {"messages": [response]}

    # If KB empty, fallback to web
    return websearch_node(state)


def websearch_node(state: ChatState):
    """Answer using DuckDuckGo"""
    messages = state.get("messages", [])
    query = messages[-1].content
    search = DuckDuckGoSearchResults()
    results = search.run(query)
    response = AIMessage(content=f"🌐 Web search results:\n{results}")
    return {"messages": [response]}


# -------------------------------
# Build Graph with Router
# -------------------------------
graph = StateGraph(ChatState)

graph.add_node("router", router_node)
graph.add_node("knowledgebase", knowledgebase_node)
graph.add_node("websearch", websearch_node)

graph.add_edge(START, "router")

# Conditional edges
graph.add_conditional_edges(
    "router",
    lambda state: state["route"],
    {
        "knowledgebase": "knowledgebase",
        "websearch": "websearch",
    },
)

# End nodes
graph.add_edge("knowledgebase", END)
graph.add_edge("websearch", END)

chatbot = graph.compile(checkpointer=checkpointer)

# -------------------------------
# Helpers
# -------------------------------
def generate_thread_id():
    return str(uuid.uuid4())


def list_threads():
    threads = set()
    for checkpoint in checkpointer.list(None):
        cfg = checkpoint.config.get("configurable", {}) if checkpoint.config else {}
        thread_id = cfg.get("thread_id") or checkpoint.config.get("metadata", {}).get("thread_id")
        if thread_id:
            threads.add(thread_id)
    return list(threads)


def load_conversation(thread_id: str):
    state = chatbot.get_state(config={"configurable": {"thread_id": thread_id}})
    return state.values.get("messages", []) or []


def stream_response(user_message_text: str, thread_id: str = None):
    """Stream assistant response"""
    if thread_id is None:
        thread_id = generate_thread_id()

    CONFIG = {
        "configurable": {"thread_id": thread_id},
        "metadata": {"thread_id": thread_id},
        "run_name": "chat_turn",
    }

    stream_gen = chatbot.stream(
        {"messages": [HumanMessage(content=user_message_text)]},
        config=CONFIG,
        stream_mode="messages",
    )
    for message_chunk, metadata in stream_gen:
        try:
            chunk_text = getattr(message_chunk, "content", None)
            if chunk_text is None and hasattr(message_chunk, "text"):
                chunk_text = message_chunk.text
        except Exception:
            chunk_text = str(message_chunk)
        yield chunk_text or ""
