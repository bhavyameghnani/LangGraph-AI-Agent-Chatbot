// src/App.js
import React, { useState, useEffect, useRef } from "react";
import {
  Box,
  CssBaseline,
  Drawer,
  List,
  ListItemButton,
  ListItemText,
  AppBar,
  Toolbar,
  Typography,
  IconButton,
  Button,
  TextField,
  Paper,
  CircularProgress,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import SendIcon from "@mui/icons-material/Send";
import { listThreads, createThread, loadConversation, streamMessage } from "./api";

const drawerWidth = 320;

function Sidebar({ threads, currentThread, onSelectThread, onNewChat }) {
  return (
    <Drawer
      variant="permanent"
      sx={{
        width: drawerWidth,
        flexShrink: 0,
        [`& .MuiDrawer-paper`]: { width: drawerWidth, boxSizing: "border-box" },
      }}
    >
      <Toolbar />
      <Box sx={{ overflow: "auto", p: 2 }}>
        <Typography variant="h6">Conversations</Typography>
        <Button
          startIcon={<AddIcon />}
          variant="contained"
          fullWidth
          sx={{ mt: 2, mb: 2 }}
          onClick={onNewChat}
        >
          New Chat
        </Button>
        <List>
          {threads
            .slice()
            .reverse()
            .map((t) => (
              <ListItemButton
                key={t}
                selected={t === currentThread}
                onClick={() => onSelectThread(t)}
              >
                <ListItemText primary={t} />
              </ListItemButton>
            ))}
        </List>
      </Box>
    </Drawer>
  );
}

function ChatWindow({ messages, onSend, streamingText, isLoading }) {
  const [input, setInput] = useState("");
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streamingText, isLoading]);

  const handleSend = () => {
    if (!input.trim()) return;
    onSend(input);
    setInput("");
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <Box
      sx={{
        flex: 1,
        p: 2,
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        ml: `${drawerWidth}px`,
      }}
    >
      <Paper sx={{ p: 2, mb: 2 }}>
        <Typography variant="h6">LangGraph Chatbot</Typography>
      </Paper>

      <Box sx={{ flex: 1, overflowY: "auto", mb: 2 }}>
        {messages.map((m, idx) => (
          <Box
            key={idx}
            sx={{
              display: "flex",
              justifyContent: m.role === "user" ? "flex-end" : "flex-start",
              mb: 1,
            }}
          >
            <Paper sx={{ p: 1.5, maxWidth: "70%" }}>
              <Typography
                variant="body2"
                color={m.role === "user" ? "text.primary" : "text.secondary"}
              >
                {m.content}
              </Typography>
            </Paper>
          </Box>
        ))}

        {streamingText && (
          <Box sx={{ display: "flex", justifyContent: "flex-start", mb: 1 }}>
            <Paper sx={{ p: 1.5, maxWidth: "70%", opacity: 0.9 }}>
              <Typography variant="body2">{streamingText}</Typography>
            </Paper>
          </Box>
        )}

        {isLoading && !streamingText && (
          <Box sx={{ display: "flex", justifyContent: "flex-start", mb: 1 }}>
            <CircularProgress size={20} />
          </Box>
        )}

        <div ref={messagesEndRef} />
      </Box>

      <Box
        component="form"
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        sx={{ display: "flex", gap: 1 }}
      >
        <TextField
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a message"
          multiline
          maxRows={4}
          fullWidth
        />
        <IconButton color="primary" onClick={handleSend}>
          {isLoading ? <CircularProgress size={24} /> : <SendIcon />}
        </IconButton>
      </Box>
    </Box>
  );
}

function App() {
  const [threads, setThreads] = useState([]);
  const [currentThread, setCurrentThread] = useState(null);
  const [messages, setMessages] = useState([]);
  const [streamingText, setStreamingText] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const streamingRef = useRef(false);

  useEffect(() => {
    refreshThreads();
  }, []);

  async function refreshThreads() {
    try {
      const data = await listThreads();
      setThreads(data.threads || []);
      if (!currentThread && (data.threads || []).length > 0) {
        setCurrentThread(data.threads[0]);
      }
    } catch (e) {
      console.error(e);
    }
  }

  async function handleNewChat() {
    const data = await createThread();
    const tid = data.thread_id;
    setThreads((prev) => [...prev, tid]);
    setCurrentThread(tid);
    setMessages([]);
    setStreamingText("");
  }

  async function handleSelectThread(tid) {
    setCurrentThread(tid);
    setStreamingText("");
    const data = await loadConversation(tid);
    setMessages(data.messages || []);
  }

  async function handleSend(message) {
    if (!currentThread) {
      await handleNewChat();
    }
    setMessages((prev) => [...prev, { role: "user", content: message }]);
    setStreamingText("");
    setIsLoading(true);
    streamingRef.current = true;

    let assistantText = "";
    try {
      await streamMessage({
        threadId: currentThread,
        message,
        onChunk: (chunk) => {
          assistantText += chunk;
          setStreamingText(assistantText);
        },
      });

      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: assistantText },
      ]);
    } catch (e) {
      console.error("Streaming failed", e);
      setMessages((prev) => [
        ...prev,
        { role: "assistant", content: "[Error receiving response]" },
      ]);
    } finally {
      setIsLoading(false);
      setStreamingText("");
      streamingRef.current = false;
      refreshThreads();
    }
  }

  return (
    <Box sx={{ display: "flex" }}>
      <CssBaseline />
      <AppBar
        position="fixed"
        sx={{ ml: `${drawerWidth}px`, width: `calc(100% - ${drawerWidth}px)` }}
      >
        <Toolbar>
          <Typography variant="h6" noWrap component="div">
            LangGraph Chat UI
          </Typography>
        </Toolbar>
      </AppBar>

      <Sidebar
        threads={threads}
        currentThread={currentThread}
        onSelectThread={handleSelectThread}
        onNewChat={handleNewChat}
      />
      <ChatWindow
        messages={messages}
        onSend={handleSend}
        streamingText={streamingText}
        isLoading={isLoading}
      />
    </Box>
  );
}

export default App;
