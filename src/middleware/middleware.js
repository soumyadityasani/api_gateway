import axios from "axios";
import jwt from "jsonwebtoken";
import https from 'https'
import config from "../config/gateway_config.js";

/* ------------------ UTILITIES ------------------ */

function normalizePath(reqPath, basePath) {
  if (basePath && reqPath.startsWith(basePath)) {
    return reqPath.slice(basePath.length) || "/";
  }
  return reqPath;
}

function matchPath(routePath, requestPath) {
  const regex = new RegExp(
    "^" +
      routePath
        .replace(/\*\*/g, ".*")
        .replace(/\*/g, "[^/]+") +
      "$"
  );
  return regex.test(requestPath);
}

function getClientIp(req) {
  return (
    req.headers["x-forwarded-for"] ||
    req.socket.remoteAddress ||
    "unknown"
  );
}

/* ------------------ AUTH ------------------ */

function verifyJWT(req) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    throw new Error("Authorization token missing");
  }

  const token = authHeader.split(" ")[1];

  return jwt.verify(token, config.getJwtSecret());
}

export async function request_interceptor(req, res) {
  try {
    const gatewayConfig = config.config;
    const basePath = gatewayConfig.server?.basePath || "";

    const cleanPath = normalizePath(req.path, basePath);
    const method = req.method.toUpperCase();

    /* ---- Route Resolution (priority-based) ---- */
    const routes = [...gatewayConfig.routes].sort(
      (a, b) => (b.priority || 0) - (a.priority || 0)
    );

    const route = routes.find(
      (r) =>
        r.methods.includes(method) &&
        matchPath(r.path, cleanPath)
    );

    if (!route) {
      return res.status(404).json({
        success: false,
        message: "No route matched in gateway",
        path: cleanPath
      });
    }

    /* ---- Auth Handling ---- */
    if (route.auth?.required) {
      try {
        req.user = verifyJWT(req);
      } catch (err) {
        return res.status(401).json({
          success: false,
          message: "Unauthorized",
          error: err.message
        });
      }
    }

    /* ---- Service Resolution ---- */
    const serviceConfig = gatewayConfig.services[route.service];

    if (!serviceConfig) {
      return res.status(502).json({
        success: false,
        message: `Service ${route.service} not found`
      });
    }

    /* ---- Path Handling ---- */
    let targetPath;

    if (route.rewritePath) {
      targetPath = route.rewritePath;
    } else if (typeof route.stripPath === "string" && route.stripPath.length > 0) {
      targetPath = cleanPath.replace(route.stripPath, "") || "/";
    } else {
      targetPath = cleanPath;
    }

    /* ---- Target URL Construction ---- */
    const targetUrl = serviceConfig.baseUrl + targetPath;
    const targetHost = new URL(serviceConfig.baseUrl).host;

    console.log("Proxying to:", targetUrl);

    const requestHeaders = {
      // Copy original headers but filter out problematic ones
      'content-type': req.headers['content-type'] || 'application/json',
      'accept': req.headers['accept'] || 'application/json',
      'user-agent': req.headers['user-agent'] || 'API-Gateway/1.0',
      'host': targetHost,
      'x-forwarded-host': req.headers.host || 'localhost:2000',
      'x-forwarded-proto': req.protocol || 'http',
      'x-forwarded-for': getClientIp(req),
      'x-original-url': req.originalUrl,
      'x-gateway-request': 'true'
    };

    /* ---- Forward Request ---- */
    const response = await axios({
      method: req.method,
      url: targetUrl,
      headers: requestHeaders,
      data: req.body,
      params: req.query,
      timeout: serviceConfig.timeout || 10000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      httpsAgent: new (https.Agent)({ 
        rejectUnauthorized: false
      }),
      responseType: 'stream', // Important: Handle as stream to avoid buffer issues
      validateStatus: () => true
    });

    console.log('Response received:', {
      status: response.status,
      headers: response.headers
    });

    /* ---- Clean Response Headers ---- */
    const responseHeaders = { ...response.headers };
    
    // Remove problematic headers that should not be forwarded
    delete responseHeaders['connection'];
    delete responseHeaders['content-length']; // CRITICAL: Remove when Transfer-Encoding exists
    delete responseHeaders['transfer-encoding'];
    
    // Check if we need to set content-length ourselves
    if (response.data) {
      // For streaming responses, we should not set content-length
      // Let Express handle it automatically
    }
    
    // Set cleaned headers
    Object.keys(responseHeaders).forEach(key => {
      if (responseHeaders[key] !== undefined) {
        res.setHeader(key, responseHeaders[key]);
      }
    });

    // Set status and pipe the response
    res.status(response.status);
    
    // Pipe the response stream directly
    response.data.pipe(res);
    
    // Handle stream errors
    response.data.on('error', (err) => {
      console.error('Response stream error:', err);
      if (!res.headersSent) {
        res.status(500).json({
          success: false,
          message: "Stream error",
          error: err.message
        });
      }
    });

  } catch (error) {
    console.error("Gateway error:", error.message);

    console.log('path', req.path);
    
    if (error.code === 'ECONNABORTED') {
      return res.status(504).json({
        success: false,
        message: "Gateway timeout",
        error: "The request took too long to process"
      });
    }
    
    if (error.code === 'ECONNREFUSED') {
      return res.status(502).json({
        success: false,
        message: "Service unavailable",
        error: "Cannot connect to the backend service"
      });
    }

    if (!res.headersSent) {
      res.status(500).json({
        success: false,
        message: "Gateway internal error",
        error: error.message
      });
    }
  }
}