import { app } from "electron";
import {
  applyDesktopHeapGrowthDefault,
  applyEarlyChromiumHardwareAccelerationBootstrap,
} from "./desktopChromiumHardwareAccelerationBootstrap.js";

applyDesktopHeapGrowthDefault(app.commandLine);
applyEarlyChromiumHardwareAccelerationBootstrap(app);
