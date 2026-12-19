/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7d3ee283'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "3500b1b7f94b70a70a273c0108281dad"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ed00e39b3c69b7ccd85124ea1c54bded"
  }, {
    "url": "pwa-192x192.png",
    "revision": "40557f26d131882d585155918de39862"
  }, {
    "url": "index.html",
    "revision": "e320eb8df97e930146e475d991e9de4b"
  }, {
    "url": "icon.svg",
    "revision": "b02b90cdcb28a3d58fd76c338128a0c8"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "45f9dd5da8151c4e290d8f92e844dbcd"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-DPQGT86e.js",
    "revision": null
  }, {
    "url": "assets/purify.es-BE41VYJF.js",
    "revision": null
  }, {
    "url": "assets/index.es-B2MN_NyI.js",
    "revision": null
  }, {
    "url": "assets/index-a2k5JI9p.js",
    "revision": null
  }, {
    "url": "assets/index-DzW9zb_c.css",
    "revision": null
  }, {
    "url": "assets/html2canvas-BaZnUNKb.js",
    "revision": null
  }, {
    "url": "assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png",
    "revision": null
  }, {
    "url": "assets/aistudio/Dragon_DevDesk_Emblem-2_aa702545.png",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "45f9dd5da8151c4e290d8f92e844dbcd"
  }, {
    "url": "pwa-192x192.png",
    "revision": "40557f26d131882d585155918de39862"
  }, {
    "url": "pwa-512x512.png",
    "revision": "ed00e39b3c69b7ccd85124ea1c54bded"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "3500b1b7f94b70a70a273c0108281dad"
  }, {
    "url": "assets/aistudio/Fierce_Dragon_Productivity_Tools_Emblem_e989746f.png",
    "revision": "272a7dc5be6567b9a43fa6dfd3a39ae7"
  }, {
    "url": "manifest.webmanifest",
    "revision": "16aefb3ee6afcd0d90811c3671ff66d4"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
