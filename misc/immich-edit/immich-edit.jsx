#target bridge
if (BridgeTalk.appName == "bridge") {
    var immichEdit = {
        queue: new Folder(Folder.myDocuments.parent.fsName + "/Library/Application Support/Immich Edit/queue"),
        pending: null,
        pendingSince: 0,
        log: function (message) {
            var file = new File(immichEdit.queue.fsName + "/bridge.log");
            file.lineFeed = "Unix";
            file.open("a");
            file.writeln(new Date().toUTCString() + " " + message);
            file.close();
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
                var request = requests[0];
                request.open("r");
                var lines = request.read().split("\n");
                request.close();
                request.remove();
                var paths = [];
                for (var i = 0; i < lines.length; i++) {
                    if (lines[i].length > 0) {
                        paths.push(lines[i]);
                    }
                }
                if (paths.length === 0) {
                    return;
                }
                app.bringToFront();
                app.document.thumbnail = new Thumbnail(new File(paths[0]).parent);
                immichEdit.pending = paths;
                immichEdit.pendingSince = new Date().getTime();
                immichEdit.log("navigated to " + paths.length);
            } catch (e) {
                immichEdit.pending = null;
                immichEdit.log("poll failed: " + e);
            }
        },
        open: function () {
            var paths = immichEdit.pending;
            immichEdit.pending = null;
            try {
                app.document.deselectAll();
                for (var i = 0; i < paths.length; i++) {
                    app.document.select(new Thumbnail(new File(paths[i])));
                }
                immichEdit.log("selected " + app.document.selectionLength);
                var opened = app.document.chooseMenuItem("OpenInCameraRaw");
                immichEdit.log("Camera Raw: " + opened);
            } catch (e) {
                immichEdit.log("open failed: " + e);
            }
        }
    };
    app.scheduleTask("immichEdit.poll()", 750, true);
    immichEdit.log("started");
}
