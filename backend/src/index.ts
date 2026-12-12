import express from 'express';
import { loadConfig } from './config.js';
import { createApp } from './createApp.js';

const app = createApp(loadConfig(), express());

export default app;
