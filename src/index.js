import 'dotenv/config'
import express from 'express';
import config from './config/gateway_config.js';
import { request_interceptor } from './middleware/middleware.js';

const app = express();

// Increase body parser limits for better performance
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

const PORT = config.getPort();

// Main middleware to handle all requests
app.use(request_interceptor);

app.listen(PORT, () => {
  console.log(`🚀 API Gateway running on port ${PORT}`);
});