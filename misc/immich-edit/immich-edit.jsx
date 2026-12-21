#target bridge
if (BridgeTalk.appName == "bridge") {
    var immichEdit = {
        queue: new Folder(Folder.myDocuments.parent.fsName + "/Library/Application Support/Immich Edit/queue"),
        status: new Folder(Folder.myDocuments.parent.fsName + "/Library/Application Support/Immich Edit/status"),
        pending: null,
        pendingRequests: [],
        pendingSince: 0,
        maxRequestAge: 10 * 60 * 1000,
        log: function (message) {
            var file = new File(immichEdit.queue.fsName + "/bridge.log");
            file.lineFeed = "Unix";
            file.open("a");
            file.writeln(new Date().toUTCString() + " " + message);
            file.close();
        },
        mark: function (requestIds, kind) {
            if (!immichEdit.status.exists) {
                immichEdit.status.create();
            }
            for (var i = 0; i < requestIds.length; i++) {
                var marker = new File(immichEdit.status.fsName + "/" + requestIds[i] + "." + kind);
                marker.open("w");
                marker.close();
            }
        },
        requestIdOf: function (request) {
            var name = request.name.replace(/\.txt$/, "");
            return name.substring(name.indexOf("-") + 1);
        },
        poll: function () {
            try {
                if (immichEdit.pending) {
                    if (new Date().getTime() - immichEdit.pendingSince > 1500) {
                        immichEdit.open();
                    }
                    return;
                }
                if (!immichEdit.queue.exists) {
                    return;
                }
                var requests = immichEdit.queue.getFiles("*.txt");
                if (requests.length === 0) {
                    return;
                }
                var now = new Date().getTime();
                var paths = [];
                var requestIds = [];
                for (var r = 0; r < requests.length; r++) {
                    var request = requests[r];
                    var requestedAt = parseInt(request.name, 10);
                    request.open("r");
                    var lines = request.read().split("\n");
                    request.close();
                    request.remove();
                    if (isNaN(requestedAt) || now - requestedAt > immichEdit.maxRequestAge) {
                        immichEdit.log("skipped stale " + request.name);
                        continue;
                    }
                    requestIds.push(immichEdit.requestIdOf(request));
                    for (var i = 0; i < lines.length; i++) {
                        if (lines[i].length > 0 && new File(lines[i]).exists) {
                            paths.push(lines[i]);
                        }
                    }
                }
                if (paths.length === 0) {
                    return;
                }
                app.bringToFront();
                app.document.thumbnail = new Thumbnail(new File(paths[0]).parent);
                immichEdit.pending = paths;
                immichEdit.pendingRequests = requestIds;
                immichEdit.pendingSince = new Date().getTime();
                immichEdit.log("navigated to " + paths.length);
            } catch (e) {
                immichEdit.pending = null;
                immichEdit.log("poll failed: " + e);
            }
        },
        open: function () {
            var paths = immichEdit.pending;
            var requestIds = immichEdit.pendingRequests;
            immichEdit.pending = null;
            immichEdit.pendingRequests = [];
            try {
                app.document.deselectAll();
                for (var i = 0; i < paths.length; i++) {
                    app.document.select(new Thumbnail(new File(paths[i])));
                }
                immichEdit.log("selected " + app.document.selectionLength);
                immichEdit.mark(requestIds, "editing");
                var opened = app.document.chooseMenuItem("OpenInCameraRaw");
                immichEdit.log("Camera Raw: " + opened);
            } catch (e) {
                immichEdit.log("open failed: " + e);
            }
            immichEdit.mark(requestIds, "closed");
        }
    };
    app.scheduleTask("immichEdit.poll()", 750, true);
    immichEdit.log("started");
}
