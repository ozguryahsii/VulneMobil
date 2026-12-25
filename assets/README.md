icon.png ve welcome.png kullanıcı referanslarından yeniden üretildi. Expo kare simgeyi iOS için ölçekler.

splash.png, icon.png dosyasının köşeleri yuvarlatılmış kopyasıdır. iPhone açılış ekranında kullanılır.

motion/ klasöründeki parçalar welcome.png resminden kesildi; happy.png içindeki yüz ve floor.png sonradan çizildi. Parçaların resimdeki yerleri ve bütün hareketler apps/mobile/scenes.tsx dosyasındadır. iPhone bu sahneleri apps/mobile/motion.tsx, Mac ise apps/macos/motion.jsx ile oynatır. Kendiliğinden başlayan her hareket bir süre sonra durur ve Hareketi Azalt ayarında oynamaz.

sounds/ klasöründeki dosyalar bildirim sesleridir: ghost Hayalet (varsayılan), door Kapı, bell Çan, wolf Kurt. Kodla üretildiler, hazır kayıt içermezler. Uygulama paketine girerler. Sunucu, hesabın seçtiği sesin dosya adını bildirimde yollar. Dosyası olmayan eski sürümler standart sesi çalar.
