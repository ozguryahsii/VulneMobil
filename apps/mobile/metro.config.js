const config = require("expo/metro-config").getDefaultConfig(__dirname);
config.watchFolders = [
  require("path").resolve(__dirname, "../../assets"),
  require("path").resolve(__dirname, "../../contracts"),
];
module.exports = config;
