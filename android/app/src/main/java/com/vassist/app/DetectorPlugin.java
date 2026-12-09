package com.vassist.app;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Runs the YOLOv10 model on the phone's processor. */
@CapacitorPlugin(name = "Detector")
public class DetectorPlugin extends Plugin {

    // Own thread, so a running detection never delays speech or vibration.
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final OrtEnvironment env = OrtEnvironment.getEnvironment();
    private OrtSession session;

    @PluginMethod
    public void prepare(PluginCall call) {
        worker.execute(() -> {
            try {
                if (session == null) {
                    OrtSession.SessionOptions options = new OrtSession.SessionOptions();
                    options.setIntraOpNumThreads(Math.min(4, Runtime.getRuntime().availableProcessors()));
                    session = env.createSession(readAsset("public/models/yolov10n.onnx"), options);
                }
                call.resolve();
            } catch (Exception e) {
                call.reject("Could not load the detection model", e);
            }
        });
    }

    @PluginMethod
    public void detect(PluginCall call) {
        worker.execute(() -> {
            try {
                call.resolve(run(call.getString("image"), call.getFloat("minConfidence", 0.4f)));
            } catch (Exception e) {
                call.reject("Detection failed", e);
            }
        });
    }

    private JSObject run(String image, float minConfidence) throws Exception {
        byte[] jpeg = Base64.decode(image, Base64.DEFAULT);
        Bitmap bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length);
        int width = bitmap.getWidth(), height = bitmap.getHeight(), size = width * height;
        int[] pixels = new int[size];
        bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        bitmap.recycle();

        // The model wants all red values, then all green, then all blue, from 0 to 1.
        float[] input = new float[size * 3];
        for (int i = 0; i < size; i++) {
            int p = pixels[i];
            input[i] = ((p >> 16) & 255) / 255f;
            input[i + size] = ((p >> 8) & 255) / 255f;
            input[i + size * 2] = (p & 255) / 255f;
        }

        JSArray rows = new JSArray();
        long[] shape = { 1, 3, height, width };
        String name = session.getInputNames().iterator().next();
        try (
            OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(input), shape);
            OrtSession.Result result = session.run(Collections.singletonMap(name, tensor))
        ) {
            // Each row is x1, y1, x2, y2, confidence, class. YOLOv10 has already removed duplicates.
            for (float[] row : ((float[][][]) result.get(0).getValue())[0]) {
                if (row[4] < minConfidence) continue;
                JSArray values = new JSArray();
                for (int i = 0; i < 5; i++) values.put((double) row[i]);
                values.put(Math.round(row[5]));
                rows.put(values);
            }
        }
        return new JSObject().put("rows", rows);
    }

    private byte[] readAsset(String path) throws Exception {
        try (InputStream in = getContext().getAssets().open(path)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[65536];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }
}
