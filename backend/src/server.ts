import { app } from "./app.js";
import { config } from "./config/env.js";

app.listen(config.PORT, config.HOST, () => {
  console.log(`NOC API escuchando en http://${config.HOST}:${config.PORT}`);
});
