import fs from 'fs';
import yaml from 'js-yaml';

class Config {
  constructor() {
    console.log('🚀 Loading gateway configuration...');
    this.config = this.loadConfig();
    console.log('✅ Configuration loaded successfully!');
  }

  loadConfig() {
    try {
      // Read config file
      const fileContents = fs.readFileSync('gateway_config.yaml', 'utf-8');
      
      // Replace environment variables
      const processedContent = this.replaceEnvVars(fileContents);
      
      // Parse YAML
      const loadedConfig = yaml.load(processedContent);
      
      // Validate
      if (!loadedConfig || !loadedConfig.services) {
        throw new Error('Invalid config file - missing services section');
      }
      
      // Log configuration (mask secrets)
      console.log('📊 Configuration Summary:');
      console.log(`   Port: ${loadedConfig.server?.port}`);
      console.log(`   Environment: ${loadedConfig.server?.environment}`);
      console.log(`   JWT Secret: ${loadedConfig.jwt?.secret ? '***SET***' : 'MISSING!'}`);
      
      console.log('🔗 Services:');
      for (const [serviceName, serviceConfig] of Object.entries(loadedConfig.services)) {
        console.log(`   • ${serviceName}: ${serviceConfig.baseUrl}`);
      }
      
      return loadedConfig;
      
    } catch (error) {
      console.error('❌ ERROR loading config:', error.message);
      throw error; // Don't use fallback in production
    }
  }

  replaceEnvVars(content) {
    // Replace ${VAR_NAME} with process.env.VAR_NAME
    return content.replace(/\${([^}]+)}/g, (match, envVarName) => {
      const varName = envVarName.trim();
      const value = process.env[varName];
      
      if (value === undefined) {
        console.error(`❌ Environment variable "${varName}" is not set!`);
        console.error(`   Please set ${varName} in your .env file or environment`);
        throw new Error(`Missing environment variable: ${varName}`);
      }
      
      // Don't log sensitive values
      if (varName.includes('SECRET') || varName.includes('KEY') || varName.includes('PASSWORD')) {
        console.log(`✅ Using environment variable: ${varName}=***HIDDEN***`);
      } else {
        console.log(`✅ Using environment variable: ${varName}=${value}`);
      }
      
      return value;
    });
  }

  getServiceUrl(serviceName) {
    const service = this.config.services[serviceName];
    if (!service) {
      throw new Error(`Service "${serviceName}" not found in config`);
    }
    
    const url = service.baseUrl;
    if (!url || url.trim() === '') {
      throw new Error(`Service "${serviceName}" has empty URL`);
    }
    
    return url;
  }

  getJwtSecret() {
    const secret = this.config.jwt?.secret;
    if (!secret) {
      throw new Error('JWT secret is not configured');
    }
    return secret;
  }

  getPort() {
    return this.config.server?.port || 2000;
  }
}

export default new Config();